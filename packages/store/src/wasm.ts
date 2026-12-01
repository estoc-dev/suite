import sqlite3InitModule, { type Database } from "@sqlite.org/sqlite-wasm";
import type { SqliteConnection, SqliteDatabases, SqliteValue } from "./sqlite-backend.ts";

const sqlite3 = await sqlite3InitModule();

class WasmConnection implements SqliteConnection {
  readonly #database: Database;

  constructor(name: string) {
    this.#database = new sqlite3.oo1.DB(name);
  }

  run(statement: string, values: readonly SqliteValue[]): Record<string, SqliteValue>[] {
    const prepared = this.#database.prepare(statement);
    try {
      for (const [at, value] of values.entries()) {
        // Left to the library, a number without a fraction is bound as an integer of 64 bits, and one
        // too large for them as another number.
        if (typeof value === "number")
          this.#database.checkRc(sqlite3.capi.sqlite3_bind_double(prepared, at + 1, value));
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
    return sqlite3.capi.sqlite3_get_autocommit(this.#database.affirmOpen()) === 0;
  }

  close(): void {
    this.#database.close();
  }
}

/** Both databases in memory, and gone when the backend is closed. */
export function wasmDatabases(): SqliteDatabases {
  return { open: () => new WasmConnection(":memory:"), blobsName: ":memory:", isBlobsReadOnly: false };
}
