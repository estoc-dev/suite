import type { Link } from "@estoc/object";

/** What SQLite compares and orders by. */
export type FieldValue = number | string | Uint8Array;

export type SqliteValue = FieldValue | null;

export interface SqliteConnection {
  /**
   * Runs one statement with `values` as its parameters, and gives every row of it. No statement
   * stays open after it, holding a read lock on a file while the caller goes through the rows.
   */
  run(statement: string, values: readonly SqliteValue[]): Record<string, SqliteValue>[];
  /** Whether a `BEGIN` on the connection has neither been committed nor rolled back. */
  readonly isInTransaction: boolean;
  close(): void;
}

export interface SqliteDatabases {
  /**
   * Opens a connection that nothing else runs a statement on: the backend takes the statements of a
   * transaction to run with none between them. Its main database is that of what is kept: a
   * connection opened on blobs that are read only would attach nothing it can write.
   */
  open(): SqliteConnection;
  /** The name by which the connection attaches the database of the blobs. */
  readonly blobsName: string;
  /** Whether `blobsName` opens the blobs for reading alone. */
  readonly isBlobsReadOnly: boolean;
}

class Sql {
  readonly text: string;
  readonly values: readonly SqliteValue[];

  constructor(text: string, values: readonly SqliteValue[]) {
    this.text = text;
    this.values = values;
  }
}

/** A statement, or a piece of one, in which each value given stands as a parameter and each piece as its text. */
function sql(texts: TemplateStringsArray, ...parts: readonly (Sql | SqliteValue)[]): Sql {
  const values: SqliteValue[] = [];
  const text = texts.reduce((before, after, at) => {
    const part = parts[at - 1] as Sql | SqliteValue;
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

/**
 * A mapping reading one input is a step. These are `mapping`, by the link of its definition,
 * reading each of `inputs`.
 */
export interface Steps {
  readonly inputs: MemberQuery;
  readonly mapping: Link<unknown>;
}

/**
 * The rows that the steps gave, each where it was first given: going through the inputs in their
 * order, and the rows of an outcome as the mapping gave them.
 */
export interface OutcomeRowsQuery {
  readonly of: "outcomeRows";
  readonly steps: Steps;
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

/** Each line is one thing given: by which of the steps, of which input, and where among what the mapping gave of it. */
const givenBy = ({ inputs }: Steps, at: number, given: Sql): Sql => sql`
  SELECT ${given}, ${at} AS steps, input.place AS inputPlace
  FROM (${membersOf(inputs)}) input`;

const rowsGivenBy = (steps: Steps, at: number, column: "row" | "success"): Sql => sql`
  ${givenBy(steps, at, verbatim(`given.${column} AS link, given.position AS position`))}
  JOIN outcome_rows given ON given.mapping = ${steps.mapping} AND given.input = input.link`;

const failuresGivenBy = (steps: Steps, at: number): Sql => sql`
  ${givenBy(steps, at, verbatim("outcome.failure AS link, 0 AS position"))}
  JOIN outcomes outcome ON outcome.mapping = ${steps.mapping} AND outcome.input = input.link
  WHERE outcome.failure IS NOT NULL`;

/** Each link of `given` once, at the place of the first line that holds it going by `order`. */
const firstAmong = (given: readonly Sql[], order: string): Sql => sql`
  SELECT link, min(givenPlace) AS place
  FROM (
    SELECT link, row_number() OVER (ORDER BY ${verbatim(order)}) AS givenPlace
    FROM (${joined(given, " UNION ALL ")})
  )
  GROUP BY link`;

const firstGivenAmong = (given: readonly Sql[]): Sql => firstAmong(given, "steps, inputPlace, position");

function stepsOf(query: RowsQuery): readonly Steps[] {
  switch (query.of) {
    case "outcomeRows":
      return [query.steps];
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
      return firstGivenAmong([rowsGivenBy(query.steps, 0, "row")]);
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
 * - A group of rows, and the collection object that lists them, are kept the same way with no
 *   outcome of their own: a mapping reads a group as its input, and the outcome is of that step.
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
 * - A call made while another connection reads or writes a file waits for the lock that SQLite
 *   needs on it. The busy timeout of ten seconds counts only what SQLite sleeps between its tries
 *   for the lock, so where the file system waits within a try too, the call fails with SQLite's
 *   `database is locked` later than that.
 */
export class SqliteBackend {
  readonly #connection: SqliteConnection;

  constructor(databases: SqliteDatabases) {
    this.#connection = databases.open();
    try {
      this.#run(sql`PRAGMA busy_timeout = 10000`);
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS outcomes (
          mapping TEXT NOT NULL,
          input TEXT NOT NULL,
          failure TEXT,
          PRIMARY KEY (mapping, input)
        ) WITHOUT ROWID`);
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS outcome_rows (
          mapping TEXT NOT NULL,
          input TEXT NOT NULL,
          position INTEGER NOT NULL,
          row TEXT NOT NULL,
          success TEXT NOT NULL,
          PRIMARY KEY (mapping, input, position)
        ) WITHOUT ROWID`);
      this.#run(sql`CREATE TABLE IF NOT EXISTS objects (link TEXT PRIMARY KEY, bytes BLOB NOT NULL) WITHOUT ROWID`);
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS row_values (
          row TEXT NOT NULL,
          field TEXT NOT NULL,
          value NOT NULL,
          PRIMARY KEY (row, field)
        ) WITHOUT ROWID`);
      this.#run(sql`ATTACH DATABASE ${databases.blobsName} AS store`);
      if (databases.isBlobsReadOnly) {
        // SQLite reads a file at the first statement, so one without the blobs table is refused here and not at the first read.
        this.#run(sql`SELECT link, bytes FROM store.blobs LIMIT 0`);
      } else {
        // FULL, the default, leaves the journal's removal unsynced, so a write
        // followed closely by a power loss can be rolled back.
        this.#run(sql`PRAGMA store.synchronous = EXTRA`);
        this.#run(sql`CREATE TABLE IF NOT EXISTS store.blobs (link TEXT PRIMARY KEY, bytes BLOB NOT NULL)`);
      }
    } catch (error) {
      this.#connection.close();
      throw error;
    }
  }

  async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    const [blob] = this.#run(sql`SELECT bytes FROM store.blobs WHERE link = ${link}`);
    return blob?.bytes as Uint8Array | undefined;
  }

  async has(link: Link<unknown>): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM store.blobs WHERE link = ${link}`).length > 0;
  }

  async hasAmong(link: Link<unknown>, members: MemberQuery): Promise<boolean> {
    return this.#run(sql`SELECT 1 FROM (${membersOf(members)}) WHERE link = ${link}`).length > 0;
  }

  /**
   * Puts the blobs one after another in the order given, or none of them. What calls this gives
   * each after the blobs it links to, but for those the file holds already, as the store does. A
   * snapshot takes the blobs listed up to a blob to hold its closure, and nothing here checks that
   * they do.
   */
  async put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<void> {
    this.#inTransaction(() => {
      for (const [link, bytes] of blobs) this.#run(sql`INSERT OR IGNORE INTO store.blobs VALUES (${link}, ${bytes})`);
    });
  }

  async blobCount(): Promise<number> {
    const [counted] = this.#run(sql`SELECT count(*) AS blobCount FROM store.blobs`);
    return counted?.blobCount as number;
  }

  /**
   * The bytes kept under `link`: those of a row, of a result, of a group or its collection object,
   * or of a blob of the schema of one.
   */
  async keptObjectAt(link: Link<unknown>): Promise<Uint8Array | undefined> {
    const [object] = this.#run(sql`SELECT bytes FROM objects WHERE link = ${link}`);
    return object?.bytes as Uint8Array | undefined;
  }

  async linksOf(query: MemberQuery, stretch?: Stretch): Promise<Link<unknown>[]> {
    const members = this.#run(sql`SELECT link FROM (${membersOf(query)}) ORDER BY place ${stretchOf(stretch)}`);
    return members.map(({ link }) => link as Link<unknown>);
  }

  async countOf(query: MemberQuery): Promise<number> {
    const [counted] = this.#run(sql`SELECT count(*) AS memberCount FROM (${membersOf(query)})`);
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

  /** The inputs that the mapping has no outcome kept of, in their order. */
  async inputsLackingOutcome({ inputs, mapping }: Steps): Promise<Link<unknown>[]> {
    const lacking = this.#run(sql`
      SELECT input.link
      FROM (${membersOf(inputs)}) input
      WHERE NOT EXISTS (
        SELECT 1 FROM outcomes outcome WHERE outcome.mapping = ${mapping} AND outcome.input = input.link
      )
      ORDER BY input.place`);
    return lacking.map(({ link }) => link as Link<unknown>);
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
      this.#run(sql`DELETE FROM outcome_rows WHERE mapping = ${mapping} AND input = ${input}`);
      for (const [link, bytes] of objects) this.#run(sql`INSERT OR REPLACE INTO objects VALUES (${link}, ${bytes})`);
      this.#run(sql`INSERT OR REPLACE INTO outcomes VALUES (${mapping}, ${input}, ${failure})`);
      for (const [position, { row, success, valuesByField }] of rows.entries()) {
        this.#run(sql`INSERT INTO outcome_rows VALUES (${mapping}, ${input}, ${position}, ${row}, ${success})`);
        for (const [field, value] of valuesByField)
          this.#run(sql`INSERT OR REPLACE INTO row_values VALUES (${row}, ${field}, ${value})`);
      }
    });
  }

  /**
   * All of `objects` or none. Each is kept under its link, with the blobs of its schema among them,
   * and what it links to besides is kept already or is a blob of the store.
   */
  async keepObjects(objects: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<void> {
    this.#inTransaction(() => {
      for (const [link, bytes] of objects) this.#run(sql`INSERT OR REPLACE INTO objects VALUES (${link}, ${bytes})`);
    });
  }

  close(): void {
    this.#connection.close();
  }

  #objectsAmong(members: Sql, stretch?: Stretch): KeptObject[] {
    const objects = this.#run(sql`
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

  #run({ text, values }: Sql): Record<string, SqliteValue>[] {
    return this.#connection.run(text, values);
  }

  #inTransaction(write: () => void): void {
    this.#run(sql`BEGIN`);
    try {
      write();
      this.#run(sql`COMMIT`);
    } catch (error) {
      // SQLite rolls back by itself on some errors, such as a full disk.
      if (this.#connection.isInTransaction) this.#run(sql`ROLLBACK`);
      throw error;
    }
  }
}
