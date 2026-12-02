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

export interface OriginFiles {
  readonly blobsPath: string;
  readonly keptOutcomesPath: string;
}

function originNameOf(path: string): string {
  /**
   * why: SQLite reads the name as a URI, and the file system then reads what is left as a URL and by
   * the names between each `/`. A path of these characters alone names the same file to all three.
   */
  if (!/^(\/[A-Za-z0-9_-]+)+$/.test(path))
    throw new Error(`${JSON.stringify(path)} is not a path of names of letters, digits, "-" and "_"`);
  /**
   * why: not `opfs-wl`, since in SQLite 3.54.1 it lets go of its lock on a file between reading it
   * and writing it, and two pages that wrote the same file lost rows and left it malformed.
   */
  return `file:${path}?vfs=opfs`;
}

/**
 * - must: open `files` in a dedicated worker of a page that is cross-origin isolated; elsewhere the
 *   `opfs` file system of SQLite is absent, and opening them fails.
 * - must: ask the browser to persist the storage of the origin, which it may otherwise clear with
 *   the files.
 */
export async function wasmDatabases(files?: OriginFiles): Promise<SqliteDatabases> {
  const [keptOutcomesName, blobsName] =
    files === undefined
      ? [":memory:", ":memory:"]
      : [originNameOf(files.keptOutcomesPath), originNameOf(files.blobsPath)];
  const sqlite3 = await sqlite3InitModule();
  return { open: () => new WasmConnection(sqlite3, keptOutcomesName), blobsName, isBlobsReadOnly: false };
}
