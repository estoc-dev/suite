import { access, mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import type { TaggedObject } from "@estoc/object";
import { describe, expect, it, onTestFinished } from "vitest";
import { BlobsBackend } from "../../src/index.ts";
import { nodeDatabase } from "../../src/node.ts";
import {
  attachDerivedDatabase,
  runOn,
  type SqliteConnection,
  type SqliteDatabase,
  type SqliteValue,
  sql,
} from "../../src/sqlite.ts";
import { wasmMemoryDatabase } from "../../src/wasm.ts";
import { pointersTo, putRoots, sortedClosureLinksOf, sortedLinksIn } from "../blobs-backend.ts";

interface FilePaths {
  readonly blobsPath: string;
  readonly derivedPath: string;
}

async function makeTemporaryFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "store-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return folder;
}

function openDatabaseAt(path: string): DatabaseSync {
  const database = new DatabaseSync(path);
  onTestFinished(() => database.close());
  return database;
}

function backendOn(blobs: SqliteDatabase, derived: SqliteDatabase): BlobsBackend {
  const backend = new BlobsBackend(blobs);
  attachDerivedDatabase(backend.connection, "derived", derived, [
    sql`CREATE TABLE IF NOT EXISTS derived.texts (text TEXT NOT NULL)`,
  ]);
  return backend;
}

function openOn(blobs: SqliteDatabase, derived: SqliteDatabase): BlobsBackend {
  const backend = backendOn(blobs, derived);
  onTestFinished(() => backend.close());
  return backend;
}

const openAt = ({ blobsPath, derivedPath }: FilePaths) => openOn(nodeDatabase(blobsPath), nodeDatabase(derivedPath));

function writeTo({ blobsPath, derivedPath }: FilePaths, roots: readonly TaggedObject[]): Promise<void> {
  const writer = backendOn(nodeDatabase(blobsPath), nodeDatabase(derivedPath));
  return putRoots(writer, roots)
    .then(() => {
      runOn(writer.connection, sql`INSERT INTO derived.texts VALUES ('derived')`);
    })
    .finally(() => writer.close());
}

const derivedTextsIn = (backend: BlobsBackend) =>
  runOn(backend.connection, sql`SELECT text FROM derived.texts ORDER BY rowid`).map(({ text }) => text);

describe("a backend of blobs with a derived database, given the paths of their files", () => {
  async function makeTemporaryFolders(): Promise<string> {
    const folder = await makeTemporaryFolder();
    await Promise.all([mkdir(join(folder, "blobs")), mkdir(join(folder, "derived"))]);
    return folder;
  }

  async function expectFilesHoldingWhatIsPut(files: FilePaths): Promise<void> {
    const roots = pointersTo("one");
    await writeTo(files, roots);
    await Promise.all([access(files.blobsPath), access(files.derivedPath)]);
    const reader = openAt(files);
    expect(await sortedLinksIn(reader)).toEqual(await sortedClosureLinksOf(roots));
    expect(derivedTextsIn(reader)).toEqual(["derived"]);
  }

  it("opens files whose paths have characters that a URL sets apart", async () => {
    const folder = await makeTemporaryFolders();
    const name = "a store?mode=memory#100%.db";
    await expectFilesHoldingWhatIsPut({
      blobsPath: join(folder, "blobs", name),
      derivedPath: join(folder, "derived", name),
    });
  });

  it.each([":memory:", "file:store.db?mode=memory"])("opens files named %s in the working directory", async (name) => {
    const folder = await makeTemporaryFolders();
    const workingDirectory = process.cwd();
    onTestFinished(() => process.chdir(workingDirectory));
    process.chdir(join(folder, "blobs"));
    await expectFilesHoldingWhatIsPut({ blobsPath: name, derivedPath: join("..", "derived", "other.db") });
    process.chdir(join(folder, "derived"));
    await expectFilesHoldingWhatIsPut({ blobsPath: join("..", "blobs", "other.db"), derivedPath: name });
  });

  it("opens both files in the working directory it is made in, where its databases were named in another", async () => {
    const folder = await makeTemporaryFolders();
    const workingDirectory = process.cwd();
    onTestFinished(() => process.chdir(workingDirectory));
    process.chdir(join(folder, "blobs"));
    const [blobs, derived] = [nodeDatabase("blobs.db"), nodeDatabase("derived.db")];
    process.chdir(join(folder, "derived"));
    const backend = openOn(blobs, derived);
    await putRoots(backend, pointersTo("one"));
    expect(await readdir(join(folder, "blobs"))).toEqual([]);
    expect((await readdir(join(folder, "derived"))).sort()).toEqual([
      "blobs.db",
      "derived.db",
      "derived.db-shm",
      "derived.db-wal",
    ]);
  });

  it("opens the files SQLite opens at the same paths, where `..` comes after a symbolic link", async () => {
    const folder = await makeTemporaryFolders();
    await mkdir(join(folder, "releases", "current"), { recursive: true });
    await symlink(join("releases", "current"), join(folder, "active"));
    // why: joined by hand, since `join` takes `..` out as a URL does.
    const files = { blobsPath: `${folder}/active/../blobs.db`, derivedPath: `${folder}/active/../derived.db` };
    const roots = pointersTo("one");
    await writeTo(files, roots);
    expect((await readdir(join(folder, "releases"))).sort()).toEqual(["blobs.db", "current", "derived.db"]);
    expect((await readdir(folder)).sort()).toEqual(["active", "blobs", "derived", "releases"]);
    const countIn = (path: string, table: string) =>
      openDatabaseAt(path).prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count;
    expect(countIn(files.blobsPath, "blobs")).toBe((await sortedClosureLinksOf(roots)).length);
    expect(countIn(files.derivedPath, "texts")).toBe(1);
  });
});

describe("a derived database in a file", () => {
  function attachTo(blobsPath: string, derivedPath: string): BlobsBackend {
    const backend = new BlobsBackend(nodeDatabase(blobsPath));
    onTestFinished(() => backend.close());
    attachDerivedDatabase(backend.connection, "derived", nodeDatabase(derivedPath), []);
    return backend;
  }

  it("is attached beside the main database that it was first attached beside, and refused beside another, also one made anew at the path of the first", async () => {
    const folder = await makeTemporaryFolder();
    const [blobsPath, derivedPath] = [join(folder, "blobs.db"), join(folder, "derived.db")];
    await writeTo({ blobsPath, derivedPath }, pointersTo("one"));
    expect(derivedTextsIn(attachTo(blobsPath, derivedPath))).toEqual(["derived"]);

    const refusal = "the database attached as derived was derived of another database than this one";
    expect(() => attachTo(join(folder, "other.db"), derivedPath)).toThrow(refusal);
    await rm(blobsPath);
    expect(() => attachTo(blobsPath, derivedPath)).toThrow(refusal);
  });
});

describe("a backend of blobs with a derived database, each in a file", () => {
  const [normal, full, extra] = [1, 2, 3];

  /** why: SQLite holds how it syncs for one connection, so it is read on the one the backend runs on. */
  function syncSettingsOf(backend: BlobsBackend) {
    const settingOf = (name: string) => Object.values(backend.connection.run(`PRAGMA ${name}`, [])[0] ?? {})[0];
    return {
      journalOfDerived: settingOf("derived.journal_mode"),
      syncOfDerived: settingOf("derived.synchronous"),
      syncOfBlobs: settingOf("main.synchronous"),
    };
  }

  /**
   * why: `unix-none` gives the connections to a file no memory to share, so SQLite, in the locking mode a
   * connection opens in, keeps a journal beside the file and not a log.
   */
  class DatabaseWithoutSharedMemory implements SqliteDatabase {
    readonly name: string;

    constructor(path: string) {
      this.name = `${pathToFileURL(path).href}?vfs=unix-none`;
    }

    open(): SqliteConnection {
      const connection = new DatabaseSync(this.name);
      const run = (statement: string, values: readonly SqliteValue[]) =>
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: an integer comes back as a bigint only from a statement set to read them so.
        connection.prepare(statement).all(...values) as Record<string, SqliteValue>[];
      return {
        run,
        attach(schemaName, database) {
          if (!(database instanceof DatabaseWithoutSharedMemory))
            throw new Error("the database to attach is not one without shared memory");
          run("ATTACH DATABASE ? AS ?", [database.name, schemaName]);
        },
        defineFunctionNamed(name, resultOf) {
          // biome-ignore lint/nursery/noUnsafeTypeAssertion: an integer comes to the function as a bigint only where it is told to take them so.
          connection.function(name, { varargs: true }, (...values) => resultOf(values as SqliteValue[]));
        },
        get isInTransaction() {
          return connection.isTransaction;
        },
        close: () => connection.close(),
      };
    }
  }

  const makeFiles = async (): Promise<FilePaths> => {
    const folder = await makeTemporaryFolder();
    return { blobsPath: join(folder, "blobs.db"), derivedPath: join(folder, "derived.db") };
  };

  it("has SQLite sync each commit to the blobs, and those to the derived database as it copies their log into the file", async () => {
    expect(syncSettingsOf(openAt(await makeFiles()))).toEqual({
      journalOfDerived: "wal",
      syncOfDerived: normal,
      syncOfBlobs: extra,
    });
  });

  it("has SQLite sync each commit to either file, where it keeps no log beside them", async () => {
    const { blobsPath, derivedPath } = await makeFiles();
    const backend = openOn(new DatabaseWithoutSharedMemory(blobsPath), new DatabaseWithoutSharedMemory(derivedPath));
    expect(syncSettingsOf(backend)).toEqual({ journalOfDerived: "delete", syncOfDerived: full, syncOfBlobs: extra });
  });
});

describe("a connection opened on a database of one SQLite", () => {
  it("attaches no database of a file of Node where it is of SQLite in WASM, and makes no file at the path", async () => {
    const path = join(await makeTemporaryFolder(), "derived.db");
    const blobs = new BlobsBackend(await wasmMemoryDatabase());
    onTestFinished(() => blobs.close());
    expect(() => blobs.connection.attach("derived", nodeDatabase(path))).toThrow(
      "not one that `wasmMemoryDatabase` or `openOriginDirectory` gave",
    );
    await expect(access(path)).rejects.toThrow(/ENOENT/);
  });

  it("attaches no database of SQLite in WASM where it is of a file of Node", async () => {
    const blobs = new BlobsBackend(nodeDatabase(join(await makeTemporaryFolder(), "blobs.db")));
    onTestFinished(() => blobs.close());
    const database = await wasmMemoryDatabase();
    expect(() => blobs.connection.attach("derived", database)).toThrow(
      "not one that `nodeDatabase` or `nodeMemoryDatabase` gave",
    );
  });
});
