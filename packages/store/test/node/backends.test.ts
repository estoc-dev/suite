import { once } from "node:events";
import { access, mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import {
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  readObjectFitting,
} from "@estoc/object";
import { any, array, boolean, integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  BlobsBackend,
  CollectionQueryable,
  FunctionTable,
  failureSchema,
  heldBlobs,
  indexOver,
  NamedFunction,
  Store,
  successSchema,
} from "../../src/index.ts";
import { nodeDatabase } from "../../src/node.ts";
import { OutcomesBackend } from "../../src/outcomes-backend.ts";
import type { SqliteConnection, SqliteDatabase, SqliteValue } from "../../src/sqlite.ts";
import { wasmMemoryDatabase } from "../../src/wasm.ts";
import {
  anything,
  blobsOf,
  describeBackend,
  failureKept,
  heldLinksOf,
  input,
  keep,
  keptIn,
  keptObjectOf,
  listOf,
  mapping,
  object,
  otherInput,
  otherMapping,
  rowsGiven,
  rowsKept,
  rowsWithValues,
  successOf,
  thrown,
  utf8,
} from "../backend.ts";
import { functionGiving, functionsMade, heldLinksIn } from "../objects.ts";

function openDatabaseAt(path: string): DatabaseSync {
  const database = new DatabaseSync(path);
  onTestFinished(() => database.close());
  return database;
}

async function makeTemporaryPath(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "store-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return join(folder, "store.db");
}

interface FilePaths {
  readonly blobsPath?: string;
  readonly keptOutcomesPath?: string;
}

const openPair = ({ blobsPath, keptOutcomesPath }: FilePaths = {}): OutcomesBackend =>
  new OutcomesBackend(
    new BlobsBackend(nodeDatabase(blobsPath)),
    keptOutcomesPath === undefined ? undefined : nodeDatabase(keptOutcomesPath),
  );

function open(files?: FilePaths): OutcomesBackend {
  const backend = openPair(files);
  onTestFinished(() => backend.blobs.close());
  return backend;
}

function openBlobs(path: string): BlobsBackend {
  const backend = new BlobsBackend(nodeDatabase(path));
  onTestFinished(() => backend.close());
  return backend;
}

const openBlobsAt = (path: string) => open({ blobsPath: path });
const openKeptOutcomesAt = (path: string) => open({ keptOutcomesPath: path });

describeBackend("a pair of backends in files", async () =>
  open({ blobsPath: await makeTemporaryPath(), keptOutcomesPath: await makeTemporaryPath() }),
);

describe("a pair of backends with its blobs in a file", () => {
  it("reads what was put before, when the file is opened again", async () => {
    const path = await makeTemporaryPath();
    const blobs = blobsOf("one", "two");
    const writer = openPair({ blobsPath: path });
    await writer.blobs.put(blobs);
    writer.blobs.close();
    const reader = openBlobsAt(path);
    for (const [link, bytes] of blobs) expect(await reader.blobs.get(link)).toEqual(bytes);
    expect(await heldLinksOf(reader)).toEqual([...blobs.keys()]);
  });

  it("reads what another backend open on the same file puts", async () => {
    const path = await makeTemporaryPath();
    const [writer, reader] = [openBlobsAt(path), openBlobsAt(path)];
    const one = utf8("one");
    await writer.blobs.put(new Map([[linkOf(one), one]]));
    expect(await reader.blobs.get(linkOf(one))).toEqual(one);
    expect(await heldLinksOf(reader)).toEqual([linkOf(one)]);
  });

  it("keeps none of its outcomes in the file", async () => {
    const path = await makeTemporaryPath();
    const writer = openPair({ blobsPath: path });
    await keep(writer, mapping, input, rowsGiven("one"));
    writer.blobs.close();
    expect(await keptIn(openBlobsAt(path), mapping, input)).toBeUndefined();
    const tables = openDatabaseAt(path).prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
    expect(tables).toEqual([{ name: "blobs" }]);
  });

  it("takes the first so many of its blobs by their order, where their rowids skip some", async () => {
    const [a, b, c] = [linkOf(utf8("one")), linkOf(utf8("two")), linkOf(utf8("three"))];
    const path = await makeTemporaryPath();
    const database = new DatabaseSync(path);
    database.exec("CREATE TABLE blobs (link TEXT PRIMARY KEY, bytes BLOB NOT NULL)");
    const insert = database.prepare("INSERT INTO blobs (rowid, link, bytes) VALUES (?, ?, ?)");
    insert.run(1, a, utf8("one"));
    insert.run(2, b, utf8("two"));
    insert.run(7, c, utf8("three"));
    database.close();
    const reader = openBlobsAt(path);
    expect(await reader.blobs.blobCount()).toBe(3);
    expect(await reader.linksOf({ of: "blobs", blobCount: 3 })).toEqual([a, b, c]);
    expect(await reader.linksOf({ of: "blobs", blobCount: 2 })).toEqual([a, b]);
  });
});

describe("a pair of backends given the paths of its files", () => {
  const filesIn = (folder: string, name: string): Required<FilePaths> => ({
    blobsPath: join(folder, "blobs", name),
    keptOutcomesPath: join(folder, "kept", name),
  });

  async function makeTemporaryFolders(): Promise<string> {
    const folder = dirname(await makeTemporaryPath());
    await Promise.all([mkdir(join(folder, "blobs")), mkdir(join(folder, "kept"))]);
    return folder;
  }

  async function expectFilesHoldingWhatIsPut(files: Required<FilePaths>): Promise<void> {
    const blobs = blobsOf("one");
    const writer = openPair(files);
    await writer.blobs.put(blobs);
    await keep(writer, mapping, input, rowsGiven());
    writer.blobs.close();
    await Promise.all([access(files.blobsPath), access(files.keptOutcomesPath)]);
    const reader = open(files);
    expect(await heldLinksOf(reader)).toEqual([...blobs.keys()]);
    expect(await keptIn(reader, mapping, input)).toEqual(rowsKept());
  }

  it("opens files whose paths have characters that a URL sets apart", async () => {
    await expectFilesHoldingWhatIsPut(filesIn(await makeTemporaryFolders(), "a store?mode=memory#100%.db"));
  });

  it.each([":memory:", "file:store.db?mode=memory"])("opens files named %s in the working directory", async (name) => {
    const folder = await makeTemporaryFolders();
    const workingDirectory = process.cwd();
    onTestFinished(() => process.chdir(workingDirectory));
    process.chdir(join(folder, "blobs"));
    await expectFilesHoldingWhatIsPut({
      blobsPath: name,
      keptOutcomesPath: join("..", "kept", "other.db"),
    });
    process.chdir(join(folder, "kept"));
    await expectFilesHoldingWhatIsPut({
      blobsPath: join("..", "blobs", "other.db"),
      keptOutcomesPath: name,
    });
  });

  it("opens both files in the working directory it is made in, where its databases were named in another", async () => {
    const folder = await makeTemporaryFolders();
    const workingDirectory = process.cwd();
    onTestFinished(() => process.chdir(workingDirectory));
    process.chdir(join(folder, "blobs"));
    const [blobs, keptOutcomes] = [nodeDatabase("blobs.db"), nodeDatabase("kept.db")];
    process.chdir(join(folder, "kept"));
    const backend = new OutcomesBackend(new BlobsBackend(blobs), keptOutcomes);
    onTestFinished(() => backend.blobs.close());
    await backend.blobs.put(blobsOf("one"));
    await keep(backend, mapping, input, rowsGiven());
    expect(await readdir(join(folder, "blobs"))).toEqual([]);
    expect((await readdir(join(folder, "kept"))).sort()).toEqual(["blobs.db", "kept.db", "kept.db-shm", "kept.db-wal"]);
  });

  it("opens the files SQLite opens at the same paths, where `..` comes after a symbolic link", async () => {
    const folder = await makeTemporaryFolders();
    await mkdir(join(folder, "releases", "current"), { recursive: true });
    await symlink(join("releases", "current"), join(folder, "active"));
    // why: joined by hand, since `join` takes `..` out as a URL does.
    const files = {
      blobsPath: `${folder}/active/../blobs.db`,
      keptOutcomesPath: `${folder}/active/../kept.db`,
    };
    const writer = openPair(files);
    await writer.blobs.put(blobsOf("one"));
    await keep(writer, mapping, input, rowsGiven());
    writer.blobs.close();
    expect((await readdir(join(folder, "releases"))).sort()).toEqual(["blobs.db", "current", "kept.db"]);
    expect((await readdir(folder)).sort()).toEqual(["active", "blobs", "kept", "releases"]);
    const countIn = (path: string, table: string) =>
      openDatabaseAt(path).prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count;
    expect(countIn(files.blobsPath, "blobs")).toBe(1);
    expect(countIn(files.keptOutcomesPath, "outcomes")).toBe(1);
  });
});

describe("a pair of backends with its outcomes in a file", () => {
  it("gives what was kept before, when the file is opened again", async () => {
    const path = await makeTemporaryPath();
    const writer = openPair({ keptOutcomesPath: path });
    await keep(writer, mapping, input, rowsGiven("one", "two"));
    await keep(writer, mapping, otherInput, thrown);
    writer.blobs.close();
    const reader = openKeptOutcomesAt(path);
    expect(await keptIn(reader, mapping, input)).toEqual(rowsKept("one", "two"));
    expect(await keptIn(reader, mapping, otherInput)).toEqual(failureKept);
  });

  it("gives what another backend open on the same file keeps, whatever blobs each holds", async () => {
    const path = await makeTemporaryPath();
    const [writer, reader] = [openKeptOutcomesAt(path), openKeptOutcomesAt(path)];
    await writer.blobs.put(blobsOf("one"));
    await keep(writer, mapping, input, rowsGiven("a row"));
    expect(await keptIn(reader, mapping, input)).toEqual(rowsKept("a row"));
    expect(await heldLinksOf(reader)).toEqual([]);
  });

  it("keeps the values of the rows where a statement selects the rows of a mapping and orders them", async () => {
    const path = await makeTemporaryPath();
    const writer = openPair({ keptOutcomesPath: path });
    const letters = rowsWithValues({
      "of bytes": { kind: "letter", rank: utf8("last") },
      "of a string": { kind: "letter", rank: "second" },
      "of a number": { kind: "letter", rank: 2 },
      "of another kind": { kind: "digit", rank: 1 },
      "of no rank": { kind: "letter" },
    });
    await keep(writer, mapping, input, letters);
    await keep(writer, mapping, otherInput, rowsWithValues({ "of a number": { kind: "letter", rank: 2 } }));
    await keep(writer, mapping, mapping, rowsWithValues({ "of a lower number": { kind: "letter", rank: -1 } }));
    await keep(writer, otherMapping, input, rowsWithValues({ "of another mapping": { kind: "letter", rank: 0 } }));
    writer.blobs.close();
    const rows = openDatabaseAt(path)
      .prepare(`
        SELECT DISTINCT given.row
        FROM outcome_rows given
        JOIN row_values kind ON kind.row = given.row AND kind.field = 'kind' AND kind.value = 'letter'
        LEFT JOIN row_values rank ON rank.row = given.row AND rank.field = 'rank'
        WHERE given.mapping = ?
        ORDER BY rank.value, given.row
      `)
      .all(mapping);
    expect(rows.map(({ row }) => row)).toEqual(
      ["of no rank", "of a lower number", "of a number", "of a string", "of bytes"].map((text) => linkOf(utf8(text))),
    );
  });

  it("keeps the results where a statement selects those of a mapping", async () => {
    const path = await makeTemporaryPath();
    const writer = openPair({ keptOutcomesPath: path });
    await keep(writer, mapping, input, rowsGiven("one", "two"));
    await keep(writer, mapping, otherInput, thrown);
    await keep(writer, otherMapping, input, rowsGiven("three"));
    writer.blobs.close();
    const results = openDatabaseAt(path)
      .prepare(`
        SELECT link, bytes FROM objects
        WHERE link IN (SELECT success FROM outcome_rows WHERE mapping = :mapping)
          OR link IN (SELECT failure FROM outcomes WHERE mapping = :mapping)
        ORDER BY link
      `)
      .all({ mapping });
    const kept = [successOf("one"), successOf("two"), "it threw"].map(keptObjectOf);
    expect(results).toEqual(kept.sort((a, b) => (a.link < b.link ? -1 : 1)));
  });

  it("keeps none of its blobs in the file", async () => {
    const path = await makeTemporaryPath();
    const writer = openPair({ keptOutcomesPath: path });
    await writer.blobs.put(blobsOf("one"));
    writer.blobs.close();
    expect(await heldLinksOf(openKeptOutcomesAt(path))).toEqual([]);
  });
});

describe("a pair of backends with its outcomes and its blobs in files", () => {
  const [normal, full, extra] = [1, 2, 3];

  /** why: SQLite holds how it syncs for one connection, so it is read on the one the backends run on. */
  function syncSettingsOf({ blobs }: OutcomesBackend) {
    const settingOf = (name: string) => Object.values(blobs.connection.run(`PRAGMA ${name}`, [])[0] ?? {})[0];
    return {
      journalOfOutcomes: settingOf("kept.journal_mode"),
      syncOfOutcomes: settingOf("kept.synchronous"),
      syncOfBlobs: settingOf("main.synchronous"),
    };
  }

  /**
   * why: `unix-none` gives the connections to a file no memory to share, as the files of an origin that
   * workers share give none, and SQLite keeps no log beside such a file.
   */
  class DatabaseWithoutSharedMemory implements SqliteDatabase {
    readonly name: string;

    constructor(path: string) {
      this.name = `${pathToFileURL(path).href}?vfs=unix-none`;
    }

    open(): SqliteConnection {
      const connection = new DatabaseSync(this.name);
      const run = (statement: string, values: readonly SqliteValue[]) =>
        connection.prepare(statement).all(...values) as Record<string, SqliteValue>[];
      return {
        run,
        attach(schemaName, database) {
          if (database !== undefined && !(database instanceof DatabaseWithoutSharedMemory))
            throw new Error("the database to attach is not one without shared memory");
          run("ATTACH DATABASE ? AS ?", [database?.name ?? ":memory:", schemaName]);
        },
        get isInTransaction() {
          return connection.isTransaction;
        },
        close: () => connection.close(),
      };
    }
  }

  const makeFiles = async (): Promise<Required<FilePaths>> => ({
    blobsPath: await makeTemporaryPath(),
    keptOutcomesPath: await makeTemporaryPath(),
  });

  it("has SQLite sync each commit to the blobs, and those to its outcomes as it copies their log into the file", async () => {
    expect(syncSettingsOf(open(await makeFiles()))).toEqual({
      journalOfOutcomes: "wal",
      syncOfOutcomes: normal,
      syncOfBlobs: extra,
    });
  });

  it("has SQLite sync each commit to either file, where it keeps no log beside them", async () => {
    const { blobsPath, keptOutcomesPath } = await makeFiles();
    const blobs = new BlobsBackend(new DatabaseWithoutSharedMemory(blobsPath));
    onTestFinished(() => blobs.close());
    expect(syncSettingsOf(new OutcomesBackend(blobs, new DatabaseWithoutSharedMemory(keptOutcomesPath)))).toEqual({
      journalOfOutcomes: "delete",
      syncOfOutcomes: full,
      syncOfBlobs: extra,
    });
  });
});

describe("a pair of backends on files that another connection is writing", () => {
  const heldTime = 300;

  async function beginWriteOf(path: string): Promise<void> {
    const writer = new Worker(
      `
        const { DatabaseSync } = require("node:sqlite");
        const { parentPort, workerData } = require("node:worker_threads");
        const database = new DatabaseSync(workerData.path);
        database.exec("BEGIN IMMEDIATE");
        parentPort.postMessage("writing");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData.heldTime);
        database.exec("COMMIT");
        database.close();
      `,
      { eval: true, workerData: { path, heldTime } },
    );
    onTestFinished(async () => {
      await writer.terminate();
    });
    await once(writer, "message");
  }

  async function openFiles(): Promise<{ backend: OutcomesBackend; files: Required<FilePaths> }> {
    const files = {
      blobsPath: await makeTemporaryPath(),
      keptOutcomesPath: await makeTemporaryPath(),
    };
    return { backend: open(files), files };
  }

  it("puts once the other has committed to the blobs", async () => {
    const { backend, files } = await openFiles();
    const blobs = blobsOf("one");
    await beginWriteOf(files.blobsPath);
    await backend.blobs.put(blobs);
    expect(await heldLinksOf(backend)).toEqual([...blobs.keys()]);
  });

  it("keeps once the other has committed to the outcomes", async () => {
    const { backend, files } = await openFiles();
    await beginWriteOf(files.keptOutcomesPath);
    await keep(backend, mapping, input, rowsGiven("a row"));
    expect(await keptIn(backend, mapping, input)).toEqual(rowsKept("a row"));
  });
});

describe("a pair of backends whose outcomes fail to open", () => {
  it("leaves the backend of its blobs open with nothing attached, and opens on it once the file is mended", async () => {
    const blobs = openBlobs(await makeTemporaryPath());
    const keptOutcomesPath = await makeTemporaryPath();
    const fileOfOutcomes = openDatabaseAt(keptOutcomesPath);
    // why: SQLite makes no table under the name of an index, though told to make it only where there is none.
    fileOfOutcomes.exec("CREATE TABLE other (value); CREATE INDEX outcomes ON other (value)");
    expect(() => new OutcomesBackend(blobs, nodeDatabase(keptOutcomesPath))).toThrow(
      "there is already an index named outcomes",
    );
    const held = blobsOf("one");
    await blobs.put(held);

    fileOfOutcomes.exec("DROP INDEX outcomes");
    const backend = new OutcomesBackend(blobs, nodeDatabase(keptOutcomesPath));
    await keep(backend, mapping, input, rowsGiven("a row"));
    expect(await heldLinksOf(backend)).toEqual([...held.keys()]);
    expect(await keptIn(backend, mapping, input)).toEqual(rowsKept("a row"));
  });
});

describe("a collection queryable given a database of another SQLite than its blobs are opened by", () => {
  it("is refused where the blobs are in the memory of SQLite in WASM, with no file made at the path given", async () => {
    const blobs = new BlobsBackend(await wasmMemoryDatabase());
    onTestFinished(() => blobs.close());
    const path = await makeTemporaryPath();
    expect(() => new CollectionQueryable(blobs, functionsMade(), nodeDatabase(path))).toThrow(
      "not one of the SQLite that opened this connection",
    );
    await expect(access(path)).rejects.toThrow(/ENOENT/);
    await new CollectionQueryable(blobs).store.snapshot();
  });

  it("is refused where the blobs are in a file of Node", async () => {
    const blobs = openBlobs(await makeTemporaryPath());
    const database = await wasmMemoryDatabase();
    expect(() => new CollectionQueryable(blobs, functionsMade(), database)).toThrow("not one that `nodeDatabase` gave");
    await new CollectionQueryable(blobs).store.snapshot();
  });
});

describe("a store whose backend has its blobs in a file", () => {
  it("reads the same from another store opened on the file", async () => {
    const path = await makeTemporaryPath();
    const note = object({ text: "hello" });
    const reply = object({ text: "hi", to: new LinkValue(note.link) });
    const writer = new CollectionQueryable(openBlobs(path));
    await writer.store.commit({ roots: [reply.link], blobs: [note.bytes, reply.bytes, ...anything.blobs] });
    const reader = new CollectionQueryable(openBlobs(path));
    expect(await heldLinksIn(reader)).toEqual(await heldLinksIn(writer));
    expect(await reader.store.closure(reply.link)).toEqual(await writer.store.closure(reply.link));
  });

  it("refuses to give a blob whose bytes were changed in the file", async () => {
    const path = await makeTemporaryPath();
    const store = new Store(openBlobs(path));
    const note = object({ text: "hello" });
    await store.commit({ roots: [note.link], blobs: [note.bytes, ...anything.blobs] });
    openDatabaseAt(path).prepare("UPDATE blobs SET bytes = ? WHERE link = ?").run(utf8("changed"), note.link);
    await expect(store.get(note.link)).rejects.toThrow(`another blob under ${note.link}`);
  });
});

describe("a store with nothing made to query it", () => {
  it("takes batches and gives their blobs, and makes no file beside that of its blobs", async () => {
    const path = await makeTemporaryPath();
    const backend = new BlobsBackend(nodeDatabase(path));
    const store = new Store(backend);
    const note = object({ text: "hello" });
    await store.commit({ roots: [note.link], blobs: [note.bytes, ...anything.blobs] });
    expect(await store.get(note.link)).toEqual(note.bytes);
    expect([...(await store.closure(note.link)).keys()]).toContain(anything.link);
    backend.close();
    expect(await readdir(dirname(path))).toEqual(["store.db"]);
  });
});

describe("a store whose backend has its outcomes in a file", () => {
  const textSchema = schema("Text", { text: string() });
  const [note, reply, textless] = [object({ text: "hello" }), object({ text: "hi" }), object({ text: "" })];

  const textsName = crypto.randomUUID();

  function textsCalling(onRead: (link: Link<unknown>) => void): NamedFunction<{ readonly text: string }> {
    return new NamedFunction(textsName, "texts", textSchema, async function* ({ link }, reader) {
      onRead(link);
      const read = await readObjectFitting(reader, link, anything);
      if (read === undefined) return;
      if (read.data.text === "") throw new Error("no text");
      yield { text: read.data.text };
    });
  }

  async function writeNotes(path: string): Promise<void> {
    const backend = new BlobsBackend(nodeDatabase(path));
    await new Store(backend).commit({
      roots: [note.link, reply.link, textless.link],
      blobs: [note.bytes, reply.bytes, textless.bytes, ...anything.blobs],
    });
    backend.close();
  }

  async function readOf({ blobsPath, keptOutcomesPath }: Required<FilePaths>, onRead: (link: Link<unknown>) => void) {
    const textsOfBlob = textsCalling(onRead);
    const backend = new BlobsBackend(nodeDatabase(blobsPath));
    try {
      const queryable = new CollectionQueryable(
        backend,
        new FunctionTable([textsOfBlob]),
        nodeDatabase(keptOutcomesPath),
      );
      const rows = indexOver(heldBlobs, textsOfBlob).boundTo(queryable.collectionOf(await queryable.store.snapshot()));
      const texts: string[] = [];
      for await (const { data } of rows.orderedBy("text")) texts.push(data.text);
      const failures: string[] = [];
      for await (const { data } of rows.results.rowsOf(failureSchema)) failures.push(data.error);
      const inputsBySuccess = new Map<Link<unknown>, Link<unknown>>();
      for await (const { data } of rows.results.rowsOf(successSchema))
        inputsBySuccess.set(data.output.link, data.input.link);
      return { texts, failures, inputsBySuccess };
    } finally {
      backend.close();
    }
  }

  it("gives what a store before it read of each blob, when both files are opened again", async () => {
    const files = {
      blobsPath: await makeTemporaryPath(),
      keptOutcomesPath: await makeTemporaryPath(),
    };
    await writeNotes(files.blobsPath);
    const read = await readOf(files, () => {});
    const textOf = (text: string) => encodeObject(textSchema, { text }).link;
    expect(read).toEqual({
      texts: ["hello", "hi"],
      failures: ["no text"],
      inputsBySuccess: new Map([
        [textOf("hello"), note.link],
        [textOf("hi"), reply.link],
      ]),
    });
    const givenLinks: Link<unknown>[] = [];
    expect(await readOf(files, (link) => givenLinks.push(link))).toEqual(read);
    expect(givenLinks).toEqual([]);
  });

  it("reads each blob again once the file is deleted", async () => {
    const files = {
      blobsPath: await makeTemporaryPath(),
      keptOutcomesPath: await makeTemporaryPath(),
    };
    await writeNotes(files.blobsPath);
    const read = await readOf(files, () => {});
    await rm(files.keptOutcomesPath);
    const givenLinks: Link<unknown>[] = [];
    expect(await readOf(files, (link) => givenLinks.push(link))).toEqual(read);
    expect(givenLinks).toContain(note.link);
  });

  it("keeps a number and a string of a row as they are, a link of a field of links as its string, and any other value as bytes", async () => {
    const files = {
      blobsPath: await makeTemporaryPath(),
      keptOutcomesPath: await makeTemporaryPath(),
    };
    await writeNotes(files.blobsPath);
    const summarySchema = schema("Summary", {
      length: integer(),
      text: string(),
      note: link(),
      isLong: boolean(),
      words: array(string()),
    });
    const summaries = functionGiving(summarySchema, ({ link }) =>
      link === note.link
        ? [{ length: 5, text: "hello", note: new LinkValue(link), isLong: false, words: ["hello"] }]
        : [],
    );
    const backend = new BlobsBackend(nodeDatabase(files.blobsPath));
    const queryable = new CollectionQueryable(backend, functionsMade(), nodeDatabase(files.keptOutcomesPath));
    const rows = await listOf(
      indexOver(heldBlobs, summaries).boundTo(queryable.collectionOf(await queryable.store.snapshot())),
    );
    backend.close();
    const database = openDatabaseAt(files.keptOutcomesPath);
    const values = database
      .prepare("SELECT field, value FROM row_values WHERE row = ? ORDER BY field")
      .all(...rows.map(({ link }) => link));
    expect(
      values.map(({ field, value }) => ({
        field,
        value: value instanceof Uint8Array ? objectFormat.decode(value) : value,
      })),
    ).toEqual([
      { field: "isLong", value: new ObjectValue(summarySchema.link, { isLong: false }) },
      { field: "length", value: 5 },
      { field: "note", value: note.link },
      { field: "text", value: "hello" },
      { field: "words", value: new ObjectValue(summarySchema.link, { words: ["hello"] }) },
    ]);
    const rowsOfTheirInput = database
      .prepare(`
        SELECT given.row
        FROM outcome_rows given
        JOIN row_values note ON note.row = given.row AND note.field = 'note' AND note.value = given.input
      `)
      .all();
    expect(rowsOfTheirInput).toEqual(rows.map(({ link }) => ({ row: link })));
  });

  it("keeps a link of a field of any value apart from a string of its text, and a statement orders the two as orderedBy does", async () => {
    const files = {
      blobsPath: await makeTemporaryPath(),
      keptOutcomesPath: await makeTemporaryPath(),
    };
    const rankSchema = schema("Rank", { rank: any() });
    const rowOf = (rank: LinkValue<unknown> | string) => encodeObject(rankSchema, { rank });
    const [ofLink, ofItsText, ofOtherText] = [rowOf(new LinkValue(note.link)), rowOf(note.link), rowOf("zzz")];
    const backend = new BlobsBackend(nodeDatabase(files.blobsPath));
    const queryable = new CollectionQueryable(backend, functionsMade(), nodeDatabase(files.keptOutcomesPath));
    await queryable.store.commit({
      roots: [ofLink.link, ofItsText.link, ofOtherText.link],
      blobs: [note.bytes, ...anything.blobs, ofLink.bytes, ofItsText.bytes, ofOtherText.bytes, ...rankSchema.blobs],
    });
    const rows = await listOf(
      heldBlobs
        .rowsOf(rankSchema)
        .boundTo(queryable.collectionOf(await queryable.store.snapshot()))
        .orderedBy("rank"),
    );
    backend.close();
    expect(rows.map(({ link }) => link)).toEqual([ofItsText.link, ofOtherText.link, ofLink.link]);
    const rowsBySql = openDatabaseAt(files.keptOutcomesPath)
      .prepare(`
        SELECT given.row
        FROM outcome_rows given
        JOIN row_values rank ON rank.row = given.row AND rank.field = 'rank'
        ORDER BY rank.value, given.row
      `)
      .all();
    expect(rowsBySql).toEqual(rows.map(({ link }) => ({ row: link })));
  });
});
