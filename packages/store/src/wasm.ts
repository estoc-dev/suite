import sqlite3InitModule, { type Database, type Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import { BlobsBackend } from "./blobs-backend.ts";
import type { SqliteConnection, SqliteDatabase, SqliteValue } from "./sqlite.ts";

class WasmConnection implements SqliteConnection {
  readonly #sqlite3: Sqlite3Static;
  readonly #database: Database;

  constructor(sqlite3: Sqlite3Static, name: string) {
    this.#sqlite3 = sqlite3;
    this.#database = new sqlite3.oo1.DB(name);
  }

  run(statement: string, values: readonly SqliteValue[]): Record<string, SqliteValue>[] {
    const prepared = this.#database.prepare(statement);
    try {
      for (const [at, value] of values.entries()) {
        // why: left to the library, a number without a fraction is bound as an integer of 64 bits, and one too large for them as another number.
        if (typeof value === "number")
          this.#database.checkRc(this.#sqlite3.capi.sqlite3_bind_double(prepared, at + 1, value));
        else prepared.bind(at + 1, value);
      }
      const rows: Record<string, SqliteValue>[] = [];
      while (prepared.step()) rows.push(prepared.get({}) as Record<string, SqliteValue>);
      return rows;
    } finally {
      prepared.finalize();
    }
  }

  attach(schemaName: string, database?: SqliteDatabase): void {
    // why: a name is read by the SQLite that attaches it, and another would read it as a file of its own.
    if (database !== undefined && !(database instanceof WasmDatabase && database.sqlite3 === this.#sqlite3))
      throw new Error("the database to attach is not one of the SQLite that opened this connection");
    this.run("ATTACH DATABASE ? AS ?", [database?.name ?? memoryName, schemaName]);
  }

  get isInTransaction(): boolean {
    return this.#sqlite3.capi.sqlite3_get_autocommit(this.#database.affirmOpen()) === 0;
  }

  close(): void {
    this.#database.close();
  }
}

/**
 * - why: `opfs` gives each file back as a transaction ends and takes it again for the next, so every worker of
 *   the origin opens the files, and a browser that is slow to give a file slows every transaction. SQLite
 *   keeps no log beside a file that workers share, so each commit to the outcomes is synced.
 *   `opfs-sahpool` takes the files once, for one worker. Which of the two suits depends on the browsers of
 *   the day, so both are given.
 * - why: not `opfs-wl`, since in SQLite 3.54.1 it lets go of its lock on a file between reading it and
 *   writing it, and two pages that wrote the same file lost rows and left it malformed.
 * - must: with `opfs`, serve the page of the worker with the headers that make it cross-origin isolated;
 *   elsewhere SQLite has no such file system, and opening the files fails.
 * - must: choose `opfs` where more than one worker is to have the files of a directory open at once; with
 *   `opfs-sahpool` they are closed to every other worker until the worker that opened them ends.
 * - must: keep to one of them for a directory whose files are to be read again; each keeps them in a way
 *   the other does not read.
 */
export type OriginFileSystem = "opfs" | "opfs-sahpool";

export interface OriginFiles {
  readonly fileSystem: OriginFileSystem;
  readonly directory: string;
  readonly blobsName: string;
  readonly keptOutcomesName: string;
}

/**
 * why: SQLite reads the name of a file as a URI, and the file system of the origin reads a directory by the
 * names between each `/`. Names of these characters alone are the same names to both.
 */
const namePattern = "[A-Za-z0-9_-]+";
const directoryPattern = new RegExp(`^(/${namePattern})+$`);
const fileNamePattern = new RegExp(`^${namePattern}$`);

function checkedDirectory(directory: string): string {
  if (!directoryPattern.test(directory))
    throw new Error(`${JSON.stringify(directory)} is not a path of names of letters, digits, "-" and "_"`);
  return directory;
}

function checkedFileName(fileName: string): string {
  if (!fileNamePattern.test(fileName))
    throw new Error(`${JSON.stringify(fileName)} is not a name of letters, digits, "-" and "_"`);
  return fileName;
}

/**
 * - why: SQLite opens each file of the directory apart from the others, so two workers that opened them at
 *   once would each be left with some, or, where the directory has none yet, each with files of its own. A
 *   lock is given whole to one of them.
 * - must: `open` closes what it opened of the directory before it fails.
 */
function openHolding<T>(directory: string, open: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(`the files under ${directory}`, { ifAvailable: true }, async (lock) => {
        if (lock === null)
          throw new Error(
            `the files under ${directory} are open elsewhere, as in another tab of this site: close it, then load this page again`,
          );
        resolve(await open());
        // why: what was opened stays open until the worker ends, so the lock is kept as long. With a
        // failure nothing is left open, and the lock goes with it.
        return new Promise<never>(() => {});
      })
      .catch(reject);
  });
}

interface StoreFileNames {
  readonly directory: string;
  readonly keptOutcomes: string;
  readonly blobs: string;
}

const pathInPoolOf = (fileName: string) => `/${fileName}`;

function pathsInPoolOf({ keptOutcomes, blobs }: StoreFileNames): string[] {
  const [keptOutcomesPath, blobsPath] = [pathInPoolOf(keptOutcomes), pathInPoolOf(blobs)];
  return [keptOutcomesPath, `${keptOutcomesPath}-wal`, blobsPath, `${blobsPath}-journal`];
}

type OpenConnection = (sqlite3: Sqlite3Static, name: string) => SqliteConnection;

const openConnection: OpenConnection = (sqlite3, name) => new WasmConnection(sqlite3, name);

/**
 * - why: SQLite lets go of its lock on a file as each transaction ends, and as the next starts reads again
 *   what another connection may have changed in it. Where the files are open to this connection alone there
 *   is none, and SQLite told so keeps its locks, on the files it attaches after as well.
 * - why: the file systems of an origin give SQLite no memory for connections to share, and it keeps a log
 *   beside a file without one only where told the file is this connection's alone.
 */
const openOnlyConnection: OpenConnection = (sqlite3, name) => {
  const connection = new WasmConnection(sqlite3, name);
  try {
    connection.run("PRAGMA locking_mode = EXCLUSIVE", []);
    return connection;
  } catch (error) {
    connection.close();
    throw error;
  }
};

const memoryName = ":memory:";

class WasmDatabase implements SqliteDatabase {
  readonly sqlite3: Sqlite3Static;
  readonly name: string;
  readonly #open: OpenConnection;

  constructor(sqlite3: Sqlite3Static, name: string, open: OpenConnection) {
    this.sqlite3 = sqlite3;
    this.name = name;
    this.#open = open;
  }

  open(): SqliteConnection {
    return this.#open(this.sqlite3, this.name);
  }
}

type MakerOf<T> = (blobs: BlobsBackend, keptOutcomes: SqliteDatabase) => T | Promise<T>;

async function openFiles<T>(
  sqlite3: Sqlite3Static,
  { keptOutcomes, blobs }: StoreFileNames,
  sqliteNameOf: (fileName: string) => string,
  open: OpenConnection,
  make: MakerOf<T>,
): Promise<T> {
  const backend = new BlobsBackend(new WasmDatabase(sqlite3, sqliteNameOf(blobs), open));
  try {
    return await make(backend, new WasmDatabase(sqlite3, sqliteNameOf(keptOutcomes), open));
  } catch (error) {
    backend.close();
    throw error;
  }
}

function openFilesInPool<T>(sqlite3: Sqlite3Static, names: StoreFileNames, make: MakerOf<T>): Promise<T> {
  const { directory } = names;
  return openHolding(directory, async () => {
    const pool = await sqlite3.installOpfsSAHPoolVfs({
      // why: SQLite keeps one pool under a name, and the name is what a file names its pool by.
      name: directory,
      directory,
      // why: left at its default, a pool that fails to open its files deletes the directory.
      preserveOnInitFailure: true,
    });
    try {
      // why: SQLite takes a file from those the pool holds and cannot wait for another to be made, so the
      // pool holds one for each path it has a file under or the store comes to name.
      const paths = new Set([...pool.getFileNames(), ...pathsInPoolOf(names)]);
      await pool.reserveMinimumCapacity(paths.size);
      // why: the pool has the files closed to every other worker, and the lock on the directory leaves this
      // the one connection opened on them.
      return await openFiles(
        sqlite3,
        names,
        (fileName) => `file:${pathInPoolOf(fileName)}?vfs=${directory}`,
        openOnlyConnection,
        make,
      );
    } catch (error) {
      // why: a pool keeps its files open whether or not a connection came to be opened on them.
      pool.pauseVfs();
      throw error;
    }
  });
}

const openFilesUnder: Readonly<
  Record<OriginFileSystem, <T>(sqlite3: Sqlite3Static, names: StoreFileNames, make: MakerOf<T>) => Promise<T>>
> = {
  opfs: (sqlite3, names, make) =>
    openFiles(sqlite3, names, (fileName) => `file:${names.directory}/${fileName}?vfs=opfs`, openConnection, make),
  "opfs-sahpool": openFilesInPool,
};

export async function wasmMemoryDatabase(): Promise<SqliteDatabase> {
  return new WasmDatabase(await sqlite3InitModule(), memoryName, openConnection);
}

/**
 * - why: it takes what to make of the files, since where that fails the files and the lock on their
 *   directory are let go here, and with `opfs-sahpool` what asked for them has no way to.
 * - must: call this in a dedicated worker; elsewhere a browser gives no file of the origin that is read and
 *   written without waiting, and opening them fails.
 */
export async function openOriginFiles<T>(files: OriginFiles, make: MakerOf<T>): Promise<T> {
  const names = {
    directory: checkedDirectory(files.directory),
    keptOutcomes: checkedFileName(files.keptOutcomesName),
    blobs: checkedFileName(files.blobsName),
  };
  return openFilesUnder[files.fileSystem](await sqlite3InitModule(), names, make);
}
