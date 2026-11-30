import { DatabaseSync, type SQLTagStore } from "node:sqlite";
import type { Link } from "@estoc/object";
import type { Backend } from "./backend.ts";
import type { KeptOutcomes } from "./kept-outcomes.ts";

/**
 * - The file is not encrypted and holds Secrets among its blobs, so it goes where only its user can
 *   read it.
 * - Stores are joined by writing bundles from one to another, not by copying their files. A file
 *   copied while it is open, as by a tool that syncs a folder, can come out damaged.
 */
export class SqliteBackend implements Backend {
  readonly #database: DatabaseSync;
  readonly #sql: SQLTagStore;

  constructor(path: string, { isReadOnly = false }: { readonly isReadOnly?: boolean } = {}) {
    this.#database = new DatabaseSync(path, { readOnly: isReadOnly });
    if (isReadOnly) {
      // SQLite reads a file at the first statement, so one without the blobs table is refused here and not at the first read.
      this.#database.exec("SELECT link, bytes FROM blobs LIMIT 0");
    } else {
      // FULL, the default, leaves the journal's removal unsynced, so a write
      // followed closely by a power loss can be rolled back.
      this.#database.exec(`
        PRAGMA synchronous = EXTRA;
        CREATE TABLE IF NOT EXISTS blobs (link TEXT PRIMARY KEY, bytes BLOB NOT NULL);
      `);
    }
    this.#sql = this.#database.createTagStore();
  }

  async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    return this.#sql.get`SELECT bytes FROM blobs WHERE link = ${link}`?.bytes as Uint8Array | undefined;
  }

  async has(link: Link<unknown>): Promise<boolean> {
    return this.#sql.get`SELECT 1 FROM blobs WHERE link = ${link}` !== undefined;
  }

  async put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<void> {
    this.#database.exec("BEGIN");
    try {
      for (const [link, bytes] of blobs) this.#sql.run`INSERT OR IGNORE INTO blobs VALUES (${link}, ${bytes})`;
      this.#database.exec("COMMIT");
    } catch (error) {
      // SQLite rolls back by itself on some errors, such as a full disk.
      if (this.#database.isTransaction) this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  async *blobs(start = 0): AsyncIterable<Link<unknown>> {
    // Read whole, so that no statement holds a read lock on the file while the caller goes through the links.
    const rows = this.#sql.all`SELECT link FROM blobs ORDER BY rowid LIMIT -1 OFFSET ${start}`;
    for (const { link } of rows) yield link as Link<unknown>;
  }

  close(): void {
    this.#database.close();
  }
}

/**
 * - A file of its own, apart from that of any backend. Deleting it drops all that is kept, and a
 *   store then reads those blobs again.
 * - The file is not encrypted, and the rows in it may hold what was taken out of Secrets, so it goes
 *   where only its user can read it.
 * - What is kept stays from one run of the program to the next, and nothing in the file says which
 *   code gave it. Where a mapping comes to give something else under the same definition, as after
 *   a change to what the package does with a blob or to a function given under a name, the file is
 *   deleted while nothing has it open.
 * - No call waits for a lock on the file, so one made while another connection reads or writes it
 *   can fail with SQLite's `database is locked`.
 */
export class SqliteKeptOutcomes implements KeptOutcomes {
  readonly #database: DatabaseSync;
  readonly #sql: SQLTagStore;

  constructor(path: string) {
    this.#database = new DatabaseSync(path);
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS outcomes (
        mapping TEXT NOT NULL,
        input TEXT NOT NULL,
        outcome BLOB NOT NULL,
        PRIMARY KEY (mapping, input)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS rows (link TEXT PRIMARY KEY, bytes BLOB NOT NULL) WITHOUT ROWID;
    `);
    this.#sql = this.#database.createTagStore();
  }

  async outcomeOf(mapping: Link<unknown>, input: Link<unknown>): Promise<Uint8Array | undefined> {
    return this.#sql.get`SELECT outcome FROM outcomes WHERE mapping = ${mapping} AND input = ${input}`?.outcome as
      | Uint8Array
      | undefined;
  }

  async rowAt(link: Link<unknown>): Promise<Uint8Array | undefined> {
    return this.#sql.get`SELECT bytes FROM rows WHERE link = ${link}`?.bytes as Uint8Array | undefined;
  }

  async keep(
    mapping: Link<unknown>,
    input: Link<unknown>,
    outcome: Uint8Array,
    rows: ReadonlyMap<Link<unknown>, Uint8Array>,
  ): Promise<void> {
    this.#database.exec("BEGIN");
    try {
      for (const [link, bytes] of rows) this.#sql.run`INSERT OR REPLACE INTO rows VALUES (${link}, ${bytes})`;
      this.#sql.run`INSERT OR REPLACE INTO outcomes VALUES (${mapping}, ${input}, ${outcome})`;
      this.#database.exec("COMMIT");
    } catch (error) {
      // SQLite rolls back by itself on some errors, such as a full disk.
      if (this.#database.isTransaction) this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.#database.close();
  }
}
