import sqlite3InitModule, { type Database, type Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import type { SqliteConnection, SqliteDatabases, SqliteValue } from "./sqlite-backend.ts";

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

  get isInTransaction(): boolean {
    return this.#sqlite3.capi.sqlite3_get_autocommit(this.#database.affirmOpen()) === 0;
  }

  close(): void {
    this.#database.close();
  }
}

/**
 * - why: `opfs` lets every worker of the origin open the files, yet opens and closes each file for every
 *   statement and transaction, which Firefox 160 takes seconds of a write for. `opfs-sahpool` keeps the files
 *   open, to one worker. Which of the two suits depends on the browsers of the day, so both are given.
 * - why: not `opfs-wl`, since in SQLite 3.54.1 it lets go of its lock on a file between reading it and
 *   writing it, and two pages that wrote the same file lost rows and left it malformed.
 * - must: with `opfs`, serve the page of the worker with the headers that make it cross-origin isolated;
 *   elsewhere SQLite has no such file system, and opening the files fails.
 * - must: with `opfs-sahpool`, the files stay open, and closed to every other worker, until the worker that
 *   opened them ends.
 * - must: each keeps the files of a directory in a way the other does not read, so give a directory to the
 *   one it was first opened with.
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
 * why: SQLite opens each file of the directory apart from the others, so two workers that opened them at once
 * would each be left with some, or, where the directory has none yet, each with files of its own. A lock is
 * given whole to one of them.
 */
function hold(directory: string): Promise<void> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(`the files under ${directory}`, { ifAvailable: true }, (lock) => {
        if (lock === null)
          throw new Error(
            `the files under ${directory} are open elsewhere, as in another tab of this site: close it, then load this page again`,
          );
        resolve();
        // why: SQLite keeps the files open until the worker ends, so the lock is kept as long.
        return new Promise<never>(() => {});
      })
      .catch(reject);
  });
}

// why: each database, the journal of each and the journal over both.
const fileCountOfAStore = 5;

type SqliteNameOf = (fileName: string) => string;

async function openPool(sqlite3: Sqlite3Static, directory: string): Promise<SqliteNameOf> {
  await hold(directory);
  const pool = await sqlite3.installOpfsSAHPoolVfs({
    // why: SQLite keeps one pool under a name, and the name is what a file names its pool by.
    name: directory,
    directory,
    // why: left at its default, a pool that fails to open its files deletes the directory.
    preserveOnInitFailure: true,
  });
  // why: SQLite takes a file from those the pool holds and cannot wait for another to be made, so the pool
  // holds, beside every file it has a name for, as many as a store comes to name.
  await pool.reserveMinimumCapacity(pool.getFileNames().length + fileCountOfAStore);
  return (fileName) => `file:/${fileName}?vfs=${directory}`;
}

const sqliteNamesUnder: Readonly<
  Record<OriginFileSystem, (sqlite3: Sqlite3Static, directory: string) => Promise<SqliteNameOf>>
> = {
  opfs: async (_, directory) => (fileName) => `file:${directory}/${fileName}?vfs=opfs`,
  "opfs-sahpool": openPool,
};

/**
 * must: open `files` in a dedicated worker; elsewhere a browser gives no file of the origin that is read
 * and written without waiting, and opening them fails.
 */
export async function wasmDatabases(files?: OriginFiles): Promise<SqliteDatabases> {
  const names =
    files === undefined
      ? undefined
      : {
          fileSystem: files.fileSystem,
          directory: checkedDirectory(files.directory),
          keptOutcomes: checkedFileName(files.keptOutcomesName),
          blobs: checkedFileName(files.blobsName),
        };
  // why: as it loads, SQLite sets up each file system of the origin that it is not told to leave, and each of
  // `opfs` and `opfs-wl` starts a worker or warns that it cannot. It reads this where the function that loads
  // it takes nothing.
  Object.assign(globalThis, {
    sqlite3ApiConfig: { disable: { vfs: { opfs: names?.fileSystem !== "opfs", "opfs-wl": true } } },
  });
  const sqlite3 = await sqlite3InitModule();
  if (names === undefined)
    return { open: () => new WasmConnection(sqlite3, ":memory:"), blobsName: ":memory:", isBlobsReadOnly: false };
  const sqliteNameOf = await sqliteNamesUnder[names.fileSystem](sqlite3, names.directory);
  return {
    open: () => new WasmConnection(sqlite3, sqliteNameOf(names.keptOutcomes)),
    blobsName: sqliteNameOf(names.blobs),
    isBlobsReadOnly: false,
  };
}
