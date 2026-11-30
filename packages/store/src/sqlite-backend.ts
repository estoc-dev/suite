import { DatabaseSync, type SQLInputValue, type SQLOutputValue, type SQLTagStore } from "node:sqlite";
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

class Sql {
  readonly text: string;
  readonly values: readonly SQLInputValue[];

  constructor(text: string, values: readonly SQLInputValue[]) {
    this.text = text;
    this.values = values;
  }
}

/** A statement, or a piece of one, in which each value given stands as a parameter and each piece as its text. */
function sql(texts: TemplateStringsArray, ...parts: readonly (Sql | SQLInputValue)[]): Sql {
  const values: SQLInputValue[] = [];
  const text = texts.reduce((before, after, at) => {
    const part = parts[at - 1] as Sql | SQLInputValue;
    if (part instanceof Sql) {
      values.push(...part.values);
      return `${before}${part.text}${after}`;
    }
    values.push(part);
    return `${before}?${after}`;
  });
  return new Sql(text, values);
}

const verbatim = (text: string): Sql => new Sql(text, []);

const joined = (pieces: readonly Sql[], separator: string): Sql =>
  new Sql(
    pieces.map(({ text }) => text).join(separator),
    pieces.flatMap(({ values }) => values),
  );

/** What SQLite compares and orders by. */
export type FieldValue = number | string | Uint8Array;

/**
 * A mapping reading one input is a step. These are each of `mappings`, by the link of its
 * definition, reading each of `inputs`.
 */
export interface Steps {
  readonly inputs: MemberQuery;
  readonly mappings: readonly Link<unknown>[];
}

/**
 * The rows that the steps gave, each where it was first given: going through `steps` in their
 * order, the inputs of each in theirs, its mappings in theirs, and the rows of an outcome as the
 * mapping gave them.
 */
export interface OutcomeRowsQuery {
  readonly of: "outcomeRows";
  readonly steps: readonly Steps[];
}

/** Those of `rows` that hold `value` under `field`, in the order they have there. */
export interface RowsWhereQuery {
  readonly of: "rowsWhere";
  readonly rows: RowsQuery;
  readonly field: string;
  readonly value: FieldValue;
}

/** The rows of each of `rows`, each where it first comes going through them in their order. */
export interface RowsUnionQuery {
  readonly of: "rowsUnion";
  readonly rows: readonly RowsQuery[];
}

export type RowsQuery = OutcomeRowsQuery | RowsWhereQuery | RowsUnionQuery;

/**
 * The results kept of every step that `rows` is read of, in the order that the rows of the same
 * steps go through them. A value asked of the rows leaves out no result.
 */
export interface ResultsQuery {
  readonly of: "results";
  readonly rows: RowsQuery;
}

/**
 * What gives links, each once and in an order, among what the two files hold when it is asked.
 * - `blobs`: the first `blobCount` blobs put, in the order they were put.
 * - `listed`: `links`, which holds each once, as they are given.
 * - `linksAt`: what the rows hold under `field`, which their schema says is a link, in the order
 *   the rows first link to them.
 */
export type MemberQuery =
  | { readonly of: "blobs"; readonly blobCount: number }
  | { readonly of: "listed"; readonly links: readonly Link<unknown>[] }
  | RowsQuery
  | ResultsQuery
  | { readonly of: "linksAt"; readonly rows: RowsQuery; readonly field: string };

/**
 * `rows` by what each holds under the fields of `by`, one after another, as SQLite orders values:
 * a row that holds nothing under a field first, then numbers, then strings by their code points,
 * then bytes. Rows that hold the same under them all go by their links, so no two are at one place.
 */
export interface RowOrder {
  readonly rows: RowsQuery;
  readonly by: readonly string[];
}

/** `count` of what is read at the most, after the first `start` of them. */
export interface Stretch {
  readonly start: number;
  readonly count: number;
}

// No blob is deleted, so the first so many are the same whatever is put after them.
const firstBlobs = (blobCount: number): Sql =>
  sql`SELECT link, rowid AS place FROM store.blobs ORDER BY rowid LIMIT ${blobCount}`;

/** Each line is one thing given: by which of the steps, of which input, by which mapping, and where among what it gave. */
const givenBy = ({ inputs, mappings }: Steps, at: number, given: Sql): Sql => sql`
  SELECT ${given}, ${at} AS steps, input.place AS inputPlace, mapping.key AS part
  FROM (${membersOf(inputs)}) input
  JOIN json_each(${JSON.stringify(mappings)}) mapping`;

const rowsGivenBy = (steps: Steps, at: number, column: "row" | "success"): Sql => sql`
  ${givenBy(steps, at, verbatim(`given.${column} AS link, given.position AS position`))}
  JOIN outcome_rows given ON given.mapping = mapping.value AND given.input = input.link`;

const failuresGivenBy = (steps: Steps, at: number): Sql => sql`
  ${givenBy(steps, at, verbatim("outcome.failure AS link, 0 AS position"))}
  JOIN outcomes outcome ON outcome.mapping = mapping.value AND outcome.input = input.link
  WHERE outcome.failure IS NOT NULL`;

/** Each link of `given` once, at the place of the first line that holds it going by `order`. */
const firstAmong = (given: readonly Sql[], order: string): Sql => sql`
  SELECT link, min(givenPlace) AS place
  FROM (
    SELECT link, row_number() OVER (ORDER BY ${verbatim(order)}) AS givenPlace
    FROM (${joined(given, " UNION ALL ")})
  )
  GROUP BY link`;

const firstGivenAmong = (given: readonly Sql[]): Sql => firstAmong(given, "steps, inputPlace, part, position");

function stepsOf(query: RowsQuery): readonly Steps[] {
  switch (query.of) {
    case "outcomeRows":
      return query.steps;
    case "rowsWhere":
      return stepsOf(query.rows);
    case "rowsUnion":
      return query.rows.flatMap(stepsOf);
  }
}

/**
 * What a row holds under `field`, NULL where it holds nothing there. The select it is written in
 * names the row `row`.
 */
const valueHeldUnder = (field: string): Sql =>
  sql`(SELECT held.value FROM row_values held WHERE held.row = row.link AND held.field = ${field})`;

/** A select of `link` and `place`: each link once, and no two at one place. */
function membersOf(query: MemberQuery): Sql {
  switch (query.of) {
    case "blobs":
      return firstBlobs(query.blobCount);
    case "listed":
      return sql`SELECT value AS link, key AS place FROM json_each(${JSON.stringify(query.links)})`;
    case "outcomeRows":
      return firstGivenAmong(query.steps.map((steps, at) => rowsGivenBy(steps, at, "row")));
    case "rowsWhere":
      return sql`
        SELECT row.link AS link, row.place AS place
        FROM (${membersOf(query.rows)}) row
        WHERE ${valueHeldUnder(query.field)} = ${query.value}`;
    case "rowsUnion":
      return firstAmong(
        query.rows.map((rows, at) => sql`SELECT link, ${at} AS branch, place AS branchPlace FROM (${membersOf(rows)})`),
        "branch, branchPlace",
      );
    case "results":
      return firstGivenAmong(
        stepsOf(query.rows).flatMap((steps, at) => [rowsGivenBy(steps, at, "success"), failuresGivenBy(steps, at)]),
      );
    case "linksAt":
      return sql`
        SELECT held.value AS link, min(row.place) AS place
        FROM (${membersOf(query.rows)}) row
        JOIN row_values held ON held.row = row.link AND held.field = ${query.field}
        GROUP BY held.value`;
  }
}

const stretchOf = (stretch: Stretch | undefined): Sql =>
  stretch === undefined ? verbatim("") : sql`LIMIT ${stretch.count} OFFSET ${stretch.start}`;

function membersInOrder({ rows, by }: RowOrder): Sql {
  const order = joined([...by.map(valueHeldUnder), verbatim("row.link")], ", ");
  return sql`
    SELECT row.link AS link, row_number() OVER (ORDER BY ${order}) AS place
    FROM (${membersOf(rows)}) row`;
}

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
  readonly row: Link<unknown>;
  /** The result that says the mapping gave `row` of the input. */
  readonly success: Link<unknown>;
  /** That of each field at the top of the row. */
  readonly valuesByField: ReadonlyMap<string, FieldValue>;
}

/** The rows in the order the mapping gave them, or the result that says it threw. */
export type KeptOutcome = { readonly rows: readonly KeptRow[] } | { readonly failure: Link<unknown> };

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
 *   store wrote and reads, kept with the blobs of their schemas, so that the closure of each is
 *   whole between the two files. The values of the fields of each row are kept beside them for SQL
 *   to compare.
 * - What a mapping gives of a blob depends on the blob and its closure alone, so what is kept holds
 *   with any blobs, and several backends may keep to the same file.
 * - Deleting the file drops all that is kept, and a store reads again what it finds no outcome for.
 *   An outcome is kept in one write with all that it gave, so a store takes one it finds as whole.
 * - A store takes an outcome given here as what the mapping gave, with nothing to check it against,
 *   so the file is trusted as that of the blobs is.
 * - What is kept stays from one run of the program to the next, and nothing in the file says which
 *   code gave it. Where a mapping comes to give something else under the same definition, as after
 *   a change to what the package does with a blob or to a function given under a name, or where the
 *   package comes to keep an outcome otherwise, the file is deleted while nothing has it open.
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

  /** The links of the blobs put, each once and in the order they were first put. */
  async *blobs(): AsyncIterable<Link<unknown>> {
    for (const { link } of this.#sql.all`SELECT link FROM store.blobs ORDER BY rowid`) yield link as Link<unknown>;
  }

  async blobCount(): Promise<number> {
    return this.#sql.get`SELECT count(*) AS blobCount FROM store.blobs`?.blobCount as number;
  }

  /** Whether the blob at `link` is one of the first `blobCount` put. */
  async hasAmongFirst(blobCount: number, link: Link<unknown>): Promise<boolean> {
    return this.#all(sql`SELECT 1 FROM (${firstBlobs(blobCount)}) WHERE link = ${link}`).length > 0;
  }

  /** The bytes kept under `link`: those of a row, of a result, or of a blob of the schema of one. */
  async keptObjectAt(link: Link<unknown>): Promise<Uint8Array | undefined> {
    return this.#sql.get`SELECT bytes FROM objects WHERE link = ${link}`?.bytes as Uint8Array | undefined;
  }

  /** What `query` gives in its order: all of it, or what `stretch` is of. */
  async linksOf(query: MemberQuery, stretch?: Stretch): Promise<Link<unknown>[]> {
    const members = this.#all(sql`SELECT link FROM (${membersOf(query)}) ORDER BY place ${stretchOf(stretch)}`);
    return members.map(({ link }) => link as Link<unknown>);
  }

  async countOf(query: MemberQuery): Promise<number> {
    const [counted] = this.#all(sql`SELECT count(*) AS memberCount FROM (${membersOf(query)})`);
    return counted?.memberCount as number;
  }

  /** What `query` gives, each with the bytes kept for it. */
  async objectsOf(query: RowsQuery | ResultsQuery): Promise<KeptObject[]> {
    return this.#objectsAmong(membersOf(query));
  }

  /** The rows in `order`, each with the bytes kept for it: all of them, or those of `stretch`. */
  async rowsInOrder(order: RowOrder, stretch?: Stretch): Promise<KeptObject[]> {
    return this.#objectsAmong(membersInOrder(order), stretch);
  }

  /** The inputs that one of the mappings has no outcome kept of, in their order. */
  async inputsLackingOutcome({ inputs, mappings }: Steps): Promise<Link<unknown>[]> {
    const lacking = this.#all(sql`
      SELECT input.link
      FROM (${membersOf(inputs)}) input
      WHERE EXISTS (
        SELECT 1
        FROM json_each(${JSON.stringify(mappings)}) mapping
        WHERE NOT EXISTS (
          SELECT 1 FROM outcomes outcome WHERE outcome.mapping = mapping.value AND outcome.input = input.link
        )
      )
      ORDER BY input.place`);
    return lacking.map(({ link }) => link as Link<unknown>);
  }

  async hasOutcome(mapping: Link<unknown>, input: Link<unknown>): Promise<boolean> {
    return this.#sql.get`SELECT 1 FROM outcomes WHERE mapping = ${mapping} AND input = ${input}` !== undefined;
  }

  /**
   * It takes the place of what was kept for `mapping` and `input`. `objects` holds each row and
   * result of `outcome` with the blobs of its schema.
   */
  async keep(
    mapping: Link<unknown>,
    input: Link<unknown>,
    outcome: KeptOutcome,
    objects: ReadonlyMap<Link<unknown>, Uint8Array>,
  ): Promise<void> {
    const failure = "failure" in outcome ? outcome.failure : null;
    const rows = "rows" in outcome ? outcome.rows : [];
    this.#inTransaction(() => {
      this.#sql.run`DELETE FROM outcome_rows WHERE mapping = ${mapping} AND input = ${input}`;
      for (const [link, bytes] of objects) this.#sql.run`INSERT OR REPLACE INTO objects VALUES (${link}, ${bytes})`;
      this.#sql.run`INSERT OR REPLACE INTO outcomes VALUES (${mapping}, ${input}, ${failure})`;
      for (const [position, { row, success, valuesByField }] of rows.entries()) {
        this.#sql.run`INSERT INTO outcome_rows VALUES (${mapping}, ${input}, ${position}, ${row}, ${success})`;
        for (const [field, value] of valuesByField)
          this.#sql.run`INSERT OR REPLACE INTO row_values VALUES (${row}, ${field}, ${value})`;
      }
    });
  }

  close(): void {
    this.#database.close();
  }

  #objectsAmong(members: Sql, stretch?: Stretch): KeptObject[] {
    const objects = this.#all(sql`
      SELECT member.link, object.bytes
      FROM (${members}) member
      LEFT JOIN objects object ON object.link = member.link
      ORDER BY member.place
      ${stretchOf(stretch)}`);
    return objects.map(({ link, bytes }) => {
      if (bytes === null) throw new Error(`an outcome kept gives ${link}, and no bytes are kept for it`);
      return { link: link as Link<unknown>, bytes: bytes as Uint8Array };
    });
  }

  /** Read whole, so that no statement holds a read lock on a file while the caller goes through what it gave. */
  #all({ text, values }: Sql): Record<string, SQLOutputValue>[] {
    return this.#database.prepare(text).all(...values);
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
