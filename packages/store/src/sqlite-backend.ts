import { DatabaseSync, type SQLOutputValue, type SQLTagStore } from "node:sqlite";
import type { Link } from "@estoc/object";

/**
 * The name under which SQLite opens the file at a path, as the system resolves the path. A URL made
 * of the path would have its `..` taken out before any symbolic link is followed, and so could name
 * another file than the path does to whatever else opens it.
 */
const sqliteNameOf = (path: string, mode: "ro" | "rwc"): string => {
  const escapedPath = path.replace(/[%?#]/g, (character) => `%${character.charCodeAt(0).toString(16)}`);
  // Without what goes before the path, SQLite reads `:memory:` as no file and a path that starts with `//` as naming a host.
  return `file:${path.startsWith("/") ? "//" : "./"}${escapedPath}?mode=${mode}`;
};

const keptObjectOf = (link: SQLOutputValue | undefined, bytes: SQLOutputValue | undefined): KeptObject => ({
  link: link as Link<unknown>,
  bytes: bytes as Uint8Array,
});

export interface SqliteFiles {
  /** Where it is left out the blobs are in memory, and go when the backend is closed. */
  readonly blobsFile?: { readonly path: string; readonly isReadOnly?: boolean };
  /** A file of its own, apart from that of any blobs. Where it is left out the outcomes are kept in memory. */
  readonly keptOutcomesFile?: { readonly path: string };
}

export interface KeptObject {
  readonly link: Link<unknown>;
  readonly bytes: Uint8Array;
}

export interface KeptRow {
  readonly row: KeptObject;
  /** The result that says the mapping gave `row` of the input. */
  readonly success: KeptObject;
}

/** What SQLite compares and orders by. */
export type FieldValue = number | string | Uint8Array;

export interface RowWithValues extends KeptRow {
  /** That of each field at the top of the row. */
  readonly valuesByField: ReadonlyMap<string, FieldValue>;
}

/** The rows in the order the mapping gave them, or the result that says it threw. */
export type KeptOutcome<R extends KeptRow = KeptRow> =
  | { readonly rows: readonly R[] }
  | { readonly failure: KeptObject };

/**
 * Two SQLite databases on one connection: the blobs of a store, and what its mappings gave of them.
 *
 * The blobs:
 *
 * - The bytes are kept as they are given; the store hashes and decodes, and hashes again what it
 *   gets back, so a file that was damaged makes reading fail.
 * - What puts blobs in the file without a store, as what copies one to another does, is trusted
 *   with the Records among them.
 * - Stores are joined by writing bundles from one to another, not by copying their files. A file
 *   copied while it is open, as by a tool that syncs a folder, can come out damaged.
 *
 * What is kept:
 *
 * - An outcome is what a mapping gave of an input: `mapping` is the link of the definition of the
 *   mapping, and `input` that of the blob it read. The rows and the results are objects that the
 *   store wrote and reads, and the values of the fields of each row are kept beside them for SQL to
 *   compare.
 * - What a mapping gives of a blob depends on the blob and its closure alone, so what is kept holds
 *   with any blobs, and several backends may keep to the same file.
 * - Deleting the file drops all that is kept, and a store reads again what it finds no outcome for.
 *   An outcome is kept in one write with all that it gave, so a store takes one it finds as whole.
 * - A store takes an outcome given here as what the mapping gave, with nothing to check it against,
 *   so the file is trusted as that of the blobs is.
 * - What is kept stays from one run of the program to the next, and nothing in the file says which
 *   code gave it. Where a mapping comes to give something else under the same definition, as after
 *   a change to what the package does with a blob or to a function given under a name, or where the
 *   package comes to keep outcomes in other tables, the file is deleted while nothing has it open.
 *
 * Both:
 *
 * - Neither file is encrypted. The blobs hold Secrets, and the rows kept may hold what was taken out
 *   of them, so both go where only their user can read them.
 * - No call waits for a lock on a file, so one made while another connection reads or writes it can
 *   fail with SQLite's `database is locked`.
 */
export class SqliteBackend {
  readonly #database: DatabaseSync;
  readonly #sql: SQLTagStore;

  constructor({ blobsFile, keptOutcomesFile }: SqliteFiles = {}) {
    // A connection that is read only attaches nothing it can write, so the one it opens is that of
    // what is kept, and the blobs are attached to it.
    this.#database = new DatabaseSync(
      keptOutcomesFile === undefined ? ":memory:" : sqliteNameOf(keptOutcomesFile.path, "rwc"),
    );
    try {
      this.#database.exec(`
        CREATE TABLE IF NOT EXISTS outcomes (
          mapping TEXT NOT NULL,
          input TEXT NOT NULL,
          failure TEXT,
          PRIMARY KEY (mapping, input)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS outcome_rows (
          mapping TEXT NOT NULL,
          input TEXT NOT NULL,
          position INTEGER NOT NULL,
          row TEXT NOT NULL,
          success TEXT NOT NULL,
          PRIMARY KEY (mapping, input, position)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS objects (link TEXT PRIMARY KEY, bytes BLOB NOT NULL) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS row_values (
          row TEXT NOT NULL,
          field TEXT NOT NULL,
          value NOT NULL,
          PRIMARY KEY (row, field)
        ) WITHOUT ROWID;
      `);
      const isReadOnly = blobsFile?.isReadOnly ?? false;
      const blobsName = blobsFile === undefined ? ":memory:" : sqliteNameOf(blobsFile.path, isReadOnly ? "ro" : "rwc");
      this.#database.prepare("ATTACH DATABASE ? AS store").run(blobsName);
      if (isReadOnly) {
        // SQLite reads a file at the first statement, so one without the blobs table is refused here and not at the first read.
        this.#database.exec("SELECT link, bytes FROM store.blobs LIMIT 0");
      } else {
        // FULL, the default, leaves the journal's removal unsynced, so a write
        // followed closely by a power loss can be rolled back.
        this.#database.exec(`
          PRAGMA store.synchronous = EXTRA;
          CREATE TABLE IF NOT EXISTS store.blobs (link TEXT PRIMARY KEY, bytes BLOB NOT NULL);
        `);
      }
    } catch (error) {
      this.#database.close();
      throw error;
    }
    this.#sql = this.#database.createTagStore();
  }

  async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    return this.#sql.get`SELECT bytes FROM store.blobs WHERE link = ${link}`?.bytes as Uint8Array | undefined;
  }

  async has(link: Link<unknown>): Promise<boolean> {
    return this.#sql.get`SELECT 1 FROM store.blobs WHERE link = ${link}` !== undefined;
  }

  /**
   * Puts the blobs one after another in the order given, or none of them. The store gives each
   * after the blobs it links to, so those listed up to a blob hold its closure.
   */
  async put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<void> {
    this.#inTransaction(() => {
      for (const [link, bytes] of blobs) this.#sql.run`INSERT OR IGNORE INTO store.blobs VALUES (${link}, ${bytes})`;
    });
  }

  /**
   * The links of the blobs put, each once and in the order they were first put, leaving out the
   * first `start`. No blob is deleted, so the rowids go up in that order.
   */
  async *blobs(start = 0): AsyncIterable<Link<unknown>> {
    // Read whole, so that no statement holds a read lock on the file while the caller goes through the links.
    const rows = this.#sql.all`SELECT link FROM store.blobs ORDER BY rowid LIMIT -1 OFFSET ${start}`;
    for (const { link } of rows) yield link as Link<unknown>;
  }

  async outcomeOf(mapping: Link<unknown>, input: Link<unknown>): Promise<KeptOutcome | undefined> {
    // One statement, so that what it gives is of one write, whatever another connection keeps meanwhile.
    const [first, ...others] = this.#sql.all`
      SELECT
        outcome.failure, failure.bytes AS failureBytes,
        given.row, row.bytes AS rowBytes,
        given.success, success.bytes AS successBytes
      FROM outcomes outcome
      LEFT JOIN objects failure ON failure.link = outcome.failure
      LEFT JOIN outcome_rows given ON given.mapping = outcome.mapping AND given.input = outcome.input
      LEFT JOIN objects row ON row.link = given.row
      LEFT JOIN objects success ON success.link = given.success
      WHERE outcome.mapping = ${mapping} AND outcome.input = ${input}
      ORDER BY given.position
    `;
    if (first === undefined) return undefined;
    if (first.failure !== null) return { failure: keptObjectOf(first.failure, first.failureBytes) };
    // An outcome with no rows comes as one line with no row in it.
    if (first.row === null) return { rows: [] };
    return {
      rows: [first, ...others].map((given) => ({
        row: keptObjectOf(given.row, given.rowBytes),
        success: keptObjectOf(given.success, given.successBytes),
      })),
    };
  }

  /** It takes the place of what was kept for `mapping` and `input`. */
  async keep(mapping: Link<unknown>, input: Link<unknown>, outcome: KeptOutcome<RowWithValues>): Promise<void> {
    const failure = "failure" in outcome ? outcome.failure : undefined;
    const rows = "rows" in outcome ? outcome.rows : [];
    this.#inTransaction(() => {
      this.#sql.run`DELETE FROM outcome_rows WHERE mapping = ${mapping} AND input = ${input}`;
      if (failure !== undefined) this.#keepObject(failure);
      this.#sql.run`INSERT OR REPLACE INTO outcomes VALUES (${mapping}, ${input}, ${failure?.link ?? null})`;
      for (const [position, { row, success, valuesByField }] of rows.entries()) {
        this.#keepObject(row);
        this.#keepObject(success);
        this.#sql
          .run`INSERT INTO outcome_rows VALUES (${mapping}, ${input}, ${position}, ${row.link}, ${success.link})`;
        for (const [field, value] of valuesByField)
          this.#sql.run`INSERT OR REPLACE INTO row_values VALUES (${row.link}, ${field}, ${value})`;
      }
    });
  }

  close(): void {
    this.#database.close();
  }

  #keepObject({ link, bytes }: KeptObject): void {
    this.#sql.run`INSERT OR REPLACE INTO objects VALUES (${link}, ${bytes})`;
  }

  #inTransaction(write: () => void): void {
    this.#database.exec("BEGIN");
    try {
      write();
      this.#database.exec("COMMIT");
    } catch (error) {
      // SQLite rolls back by itself on some errors, such as a full disk.
      if (this.#database.isTransaction) this.#database.exec("ROLLBACK");
      throw error;
    }
  }
}
