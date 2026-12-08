import sqlite3InitModule, { type Database, type Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import type { SqliteConnection, SqliteDatabase, SqliteValue } from "./sqlite.ts";

let sqliteOfWorker: Promise<Sqlite3Static> | undefined;

/**
 * - why: SQLite attaches to a connection a database of its own alone, so a worker has one SQLite, and each
 *   database given here attaches to each connection opened here.
 * - why: made as it is first asked for, since a module that waited for it would hold back the worker that
 *   imports it.
 */
function sqlite(): Promise<Sqlite3Static> {
  sqliteOfWorker ??= sqlite3InitModule();
  return sqliteOfWorker;
}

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
    if (database !== undefined && !(database instanceof WasmDatabase))
      throw new Error("the database to attach is not one that `wasmMemoryDatabase` or `databaseNamed` gave");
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
 *   keeps no log beside a file that workers share, so a database set to keep one is synced at each commit.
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

export interface OriginDirectory {
  readonly fileSystem: OriginFileSystem;
  readonly path: string;
}

export interface OriginDatabases {
  /**
   * - why: waited for, since `opfs-sahpool` makes the files a database may come to name before a connection
   *   opens it.
   * - must: with `opfs-sahpool`, have one connection alone open or attach the database of a name; it keeps
   *   its locks on the file, and another waits for them until it fails.
   */
  databaseNamed(fileName: string): Promise<SqliteDatabase>;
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

const pathInPoolOf = (fileName: string) => `/${fileName}`;

/**
 * why: SQLite takes a file from those the pool holds and cannot wait for another to be made, so the pool
 * holds one for each path it has a file under or a database asked of it may come to name: its own, and
 * those of the journal and of the log that SQLite keeps beside it.
 */
function pathsInPoolOf(fileName: string): string[] {
  const path = pathInPoolOf(fileName);
  return [path, `${path}-journal`, `${path}-wal`];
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
  readonly name: string;
  readonly #open: (name: string) => SqliteConnection;

  constructor(name: string, open: (name: string) => SqliteConnection) {
    this.name = name;
    this.#open = open;
  }

  open(): SqliteConnection {
    return this.#open(this.name);
  }
}

interface FilesOfDirectory {
  readonly open: OpenConnection;
  sqliteNameOf(fileName: string): Promise<string>;
}

class DatabasesOfDirectory implements OriginDatabases {
  readonly #sqlite3: Sqlite3Static;
  readonly #files: FilesOfDirectory;
  readonly #connections: SqliteConnection[] = [];

  constructor(sqlite3: Sqlite3Static, files: FilesOfDirectory) {
    this.#sqlite3 = sqlite3;
    this.#files = files;
  }

  async databaseNamed(fileName: string): Promise<SqliteDatabase> {
    return new WasmDatabase(await this.#files.sqliteNameOf(checkedFileName(fileName)), (name) => {
      const connection = this.#files.open(this.#sqlite3, name);
      this.#connections.push(connection);
      return connection;
    });
  }

  closeConnections(): void {
    for (const connection of this.#connections) connection.close();
  }
}

type MakerOf<T> = (databases: OriginDatabases) => T | Promise<T>;

async function giveDatabases<T>(sqlite3: Sqlite3Static, files: FilesOfDirectory, make: MakerOf<T>): Promise<T> {
  const databases = new DatabasesOfDirectory(sqlite3, files);
  try {
    return await make(databases);
  } catch (error) {
    databases.closeConnections();
    throw error;
  }
}

function openDirectoryInPool<T>(sqlite3: Sqlite3Static, directory: string, make: MakerOf<T>): Promise<T> {
  return openHolding(directory, async () => {
    const pool = await sqlite3.installOpfsSAHPoolVfs({
      // why: SQLite keeps one pool under a name, and the name is what a file names its pool by.
      name: directory,
      directory,
      // why: left at its default, a pool that fails to open its files deletes the directory.
      preserveOnInitFailure: true,
      // why: SQLite keeps the failure of a pool under its name as well, and gives it to whatever asks for
      // the pool after.
      // @ts-expect-error: the types of sqlite-wasm 3.54.1 name this option in a comment and do not declare it.
      forceReinitIfPreviouslyFailed: true,
    });
    try {
      // why: the pool is the one kept under its name, paused where what was made of it failed before.
      await pool.unpauseVfs();
      const paths = new Set(pool.getFileNames());
      return await giveDatabases(
        sqlite3,
        {
          // why: the pool has the files closed to every other worker, and each is for one connection of this.
          open: openOnlyConnection,
          async sqliteNameOf(fileName) {
            for (const path of pathsInPoolOf(fileName)) paths.add(path);
            await pool.reserveMinimumCapacity(paths.size);
            return `file:${pathInPoolOf(fileName)}?vfs=${directory}`;
          },
        },
        make,
      );
    } catch (error) {
      // why: a pool keeps its files open whether or not a connection came to be opened on them.
      pool.pauseVfs();
      throw error;
    }
  });
}

const openDirectoryUnder: Readonly<
  Record<OriginFileSystem, <T>(sqlite3: Sqlite3Static, directory: string, make: MakerOf<T>) => Promise<T>>
> = {
  opfs: (sqlite3, directory, make) =>
    giveDatabases(
      sqlite3,
      { open: openConnection, sqliteNameOf: async (fileName) => `file:${directory}/${fileName}?vfs=opfs` },
      make,
    ),
  "opfs-sahpool": openDirectoryInPool,
};

export async function wasmMemoryDatabase(): Promise<SqliteDatabase> {
  const sqlite3 = await sqlite();
  return new WasmDatabase(memoryName, (name) => openConnection(sqlite3, name));
}

/**
 * - why: it takes what to make of the databases, since where that fails the connections opened on them and
 *   the lock on their directory are let go here, and with `opfs-sahpool` what asked for them has no way to.
 * - must: call this in a dedicated worker; elsewhere a browser gives no file of the origin that is read and
 *   written without waiting, and opening one fails.
 */
export async function openOriginDirectory<T>(directory: OriginDirectory, make: MakerOf<T>): Promise<T> {
  return openDirectoryUnder[directory.fileSystem](await sqlite(), checkedDirectory(directory.path), make);
}
