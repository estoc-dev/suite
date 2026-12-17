import sqlite3InitModule, {
  type Database,
  type PreparedStatement,
  type Sqlite3Static,
  type WasmPointer,
} from "@sqlite.org/sqlite-wasm";
import type { SqliteConnection, SqliteDatabase, SqliteValue } from "./sqlite.ts";

const utf8 = new TextDecoder("utf-8", { ignoreBOM: true });

let sqliteOfWorker: Promise<Sqlite3Static> | undefined;

/**
 * - why: SQLite attaches to a connection a database of its own alone, so a worker has one SQLite.
 * - why: made as it is first asked for, since a module that waited for it would hold back the worker that
 *   imports it.
 */
function sqlite(): Promise<Sqlite3Static> {
  sqliteOfWorker ??= sqlite3InitModule().catch((error: unknown) => {
    sqliteOfWorker = undefined;
    throw error;
  });
  return sqliteOfWorker;
}

class WasmConnection implements SqliteConnection {
  readonly #sqlite3: Sqlite3Static;
  readonly #database: Database;
  readonly #directory: DirectoryInPool | undefined;
  readonly #installedFunctions: WasmPointer[] = [];

  constructor(sqlite3: Sqlite3Static, { name, directory }: WasmDatabase) {
    this.#sqlite3 = sqlite3;
    this.#database = new sqlite3.oo1.DB(name);
    this.#directory = directory;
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
      const columnNames = prepared.columnCount > 0 ? prepared.getColumnNames() : [];
      const rows: Record<string, SqliteValue>[] = [];
      while (prepared.step())
        rows.push(Object.fromEntries(columnNames.map((name, at) => [name, this.#valueAt(prepared, at)])));
      return rows;
    } finally {
      prepared.finalize();
    }
  }

  #valueAt(prepared: PreparedStatement, at: number): SqliteValue {
    return this.#valueOf(this.#sqlite3.capi.sqlite3_column_value(prepared, at));
  }

  /**
   * why: left to the library, a string is read up to a U+0000 in it, by a decoder that leaves out a U+FEFF it
   * starts with, and bytes of none are read as no value.
   */
  #valueOf(value: WasmPointer): SqliteValue {
    const { capi, wasm } = this.#sqlite3;
    const type = capi.sqlite3_value_type(value);
    if (type !== capi.SQLITE_TEXT && type !== capi.SQLITE_BLOB) {
      const scalar = capi.sqlite3_value_to_js(value);
      if (typeof scalar === "number" || scalar === null) return scalar;
      throw new Error(`the integer ${scalar} is too large to be a number`);
    }
    const start = capi.sqlite3_value_blob(value);
    const bytes = wasm.heap8u().slice(start, start + capi.sqlite3_value_bytes(value));
    return type === capi.SQLITE_TEXT ? utf8.decode(bytes) : bytes;
  }

  /** why: installed here and not by `createFunction`, which gives the function each value as the library reads it. */
  defineFunctionNamed(name: string, resultOf: (values: readonly SqliteValue[]) => SqliteValue): void {
    const { capi, wasm } = this.#sqlite3;
    const functionPointer = wasm.installFunction(
      "v(pip)",
      (context: WasmPointer, valueCount: number, valueArray: WasmPointer) => {
        try {
          const values = Array.from({ length: valueCount }, (_, at) =>
            // @ts-expect-error: the types of sqlite-wasm 3.55.0 declare `ptrSizeof`, which it lacks, and not `ptr`, which it has.
            this.#valueOf(wasm.peekPtr(wasm.ptr.add(valueArray, wasm.ptr.size * at))),
          );
          const result = resultOf(values);
          // why: a number is given as a double, as one bound to a statement is, so SQL divides what a function
          // gives as it divides what is bound. The library gives one without a fraction as an integer.
          if (typeof result === "number") capi.sqlite3_result_double(context, result);
          else capi.sqlite3_result_js(context, result);
        } catch (error) {
          // biome-ignore lint/nursery/noUnsafeTypeAssertion: the library writes what is thrown as text, whatever its type, though its type takes an `Error`.
          capi.sqlite3_result_error_js(context, error as Error);
        }
      },
    );
    this.#installedFunctions.push(functionPointer);
    this.#database.checkRc(
      capi.sqlite3_create_function_v2(this.#database, name, -1, capi.SQLITE_UTF8, 0, functionPointer, 0, 0, 0),
    );
  }

  attach(schemaName: string, database?: SqliteDatabase): void {
    if (database !== undefined && !(database instanceof WasmDatabase))
      throw new Error("the database to attach is not one that `wasmMemoryDatabase` or `openOriginDirectory` gave");
    // why: where what is made of its databases fails, a directory closes the connections it opened and has
    // no way to close another. One opened on a database in memory, besides, was not told to keep its locks
    // on the files it attaches, as those of a directory need.
    if (database?.directory !== undefined && database.directory !== this.#directory)
      throw new Error("the database to attach is of a directory, and the connection was not opened in it");
    this.run("ATTACH DATABASE ? AS ?", [database?.name ?? memoryName, schemaName]);
  }

  get isInTransaction(): boolean {
    return this.#sqlite3.capi.sqlite3_get_autocommit(this.#database.affirmOpen()) === 0;
  }

  close(): void {
    this.#database.close();
    // why: taken out as they are uninstalled, as a directory closes again the connections it opened, and the
    // place of a function uninstalled goes to the next one installed.
    for (const functionPointer of this.#installedFunctions.splice(0))
      this.#sqlite3.wasm.uninstallFunction(functionPointer);
  }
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
 * holds one for each path a database may come to name: its own, and those of the journal and of the log
 * that SQLite keeps beside it.
 */
function pathsInPoolOf(fileName: string): string[] {
  const path = pathInPoolOf(fileName);
  return [path, `${path}-journal`, `${path}-wal`];
}

const memoryName = ":memory:";

class WasmDatabase implements SqliteDatabase {
  readonly name: string;
  readonly directory: DirectoryInPool | undefined;
  readonly #open: (database: WasmDatabase) => SqliteConnection;

  constructor(
    name: string,
    directory: DirectoryInPool | undefined,
    open: (database: WasmDatabase) => SqliteConnection,
  ) {
    this.name = name;
    this.directory = directory;
    this.#open = open;
  }

  open(): SqliteConnection {
    return this.#open(this);
  }
}

class DirectoryInPool {
  readonly #sqlite3: Sqlite3Static;
  readonly #poolName: string;
  readonly #connections: SqliteConnection[] = [];

  constructor(sqlite3: Sqlite3Static, poolName: string) {
    this.#sqlite3 = sqlite3;
    this.#poolName = poolName;
  }

  databaseNamed(fileName: string): SqliteDatabase {
    return new WasmDatabase(`file:${pathInPoolOf(fileName)}?vfs=${this.#poolName}`, this, (database) => {
      const connection = new WasmConnection(this.#sqlite3, database);
      try {
        // why: SQLite lets go of its lock on a file as each transaction ends, and as the next starts reads
        // again what another connection may have changed in it. The pool has the files closed to every
        // other worker, and SQLite told so keeps its locks, on the files it attaches after as well. Only
        // so does it keep a log beside a file, as a pool gives it no memory for connections to share.
        connection.run("PRAGMA locking_mode = EXCLUSIVE", []);
        this.#connections.push(connection);
        return connection;
      } catch (error) {
        connection.close();
        throw error;
      }
    });
  }

  closeConnections(): void {
    for (const connection of this.#connections) connection.close();
  }
}

type DatabasesNamed<Names extends readonly string[]> = { readonly [At in keyof Names]: SqliteDatabase };

export async function wasmMemoryDatabase(): Promise<SqliteDatabase> {
  const sqlite3 = await sqlite();
  return new WasmDatabase(memoryName, undefined, (database) => new WasmConnection(sqlite3, database));
}

/**
 * - why: the files are in a pool of `opfs-sahpool`, which takes them once, for one worker. `opfs` gives each
 *   file back as a transaction ends and takes it again for the next, so a browser that is slow to give a file
 *   slows every transaction, and SQLite keeps no log beside a file that workers share. `opfs-wl` in SQLite
 *   3.54.1 lets go of its lock on a file between reading it and writing it, and two pages that wrote the same
 *   file lost rows and left it malformed.
 * - why: the names are given before any database is, so the pool holds the files of them all before a
 *   connection is opened, and makes none while what is made of the databases may fail.
 * - why: it takes what to make of the databases, since where that fails the connections opened on them and
 *   the lock on their directory are let go here, and what asked for them has no way to.
 * - must: call this in a dedicated worker; elsewhere a browser gives no file of the origin that is read and
 *   written without waiting, and opening one fails.
 * - must: the files are closed to every other worker until the worker that opened them ends, so give each
 *   worker that is to run at once a directory of its own.
 * - must: have one connection alone open or attach the file of each name; it keeps its locks on the file, and
 *   another waits for them until it fails.
 */
export async function openOriginDirectory<const Names extends readonly string[], T>(
  path: string,
  fileNames: Names,
  make: (databases: DatabasesNamed<Names>) => T | Promise<T>,
): Promise<T> {
  const sqlite3 = await sqlite();
  const poolName = checkedDirectory(path);
  const paths = fileNames.flatMap((fileName) => pathsInPoolOf(checkedFileName(fileName)));
  return openHolding(poolName, async () => {
    const pool = await sqlite3.installOpfsSAHPoolVfs({
      // why: SQLite keeps one pool under a name, and the name is what a file names its pool by.
      name: poolName,
      directory: poolName,
      // why: left at its default, a pool that fails to open its files deletes the directory.
      preserveOnInitFailure: true,
      // why: SQLite keeps the failure of a pool under its name as well, and gives it to whatever asks for
      // the pool after.
      // @ts-expect-error: the types of sqlite-wasm 3.55.0 name this option in a comment and do not declare it.
      forceReinitIfPreviouslyFailed: true,
    });
    const directory = new DirectoryInPool(sqlite3, poolName);
    try {
      // why: the pool is the one kept under its name, paused where what was made of it failed before.
      await pool.unpauseVfs();
      await pool.reserveMinimumCapacity(new Set([...pool.getFileNames(), ...paths]).size);
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: TypeScript has what `map` gives as an array of any length, and it is as long as the names.
      const databases = fileNames.map((fileName) => directory.databaseNamed(fileName)) as DatabasesNamed<Names>;
      return await make(databases);
    } catch (error) {
      directory.closeConnections();
      // why: a pool keeps its files open whether or not a connection came to be opened on them.
      pool.pauseVfs();
      throw error;
    }
  });
}
