import type { Link } from "@estoc/object";
import { type BlobsBackend, firstBlobs } from "@estoc/store";
import {
  joined,
  runInTransactionOn,
  runOn,
  type Sql,
  type SqliteConnection,
  type SqliteDatabase,
  type SqliteValue,
  sql,
  verbatim,
} from "@estoc/store/sqlite";

export type FieldValue = NonNullable<SqliteValue>;

export interface Steps {
  readonly inputs: MemberQuery;
  readonly mapping: Link<unknown>;
}

export interface OutcomeRowsQuery {
  readonly of: "outcomeRows";
  readonly steps: Steps;
}

export interface RowsWhereQuery {
  readonly of: "rowsWhere";
  readonly rows: RowsQuery;
  readonly field: string;
  readonly value: FieldValue;
}

export interface RowsUnionQuery {
  readonly of: "rowsUnion";
  readonly rows: readonly RowsQuery[];
}

export type RowsQuery = OutcomeRowsQuery | RowsWhereQuery | RowsUnionQuery;

export interface ResultsQuery {
  readonly of: "results";
  readonly rows: RowsQuery;
}

export type MemberQuery =
  | { readonly of: "blobs"; readonly blobCount: number }
  | { readonly of: "listed"; readonly links: ReadonlySet<Link<unknown>> }
  | RowsQuery
  | ResultsQuery
  | { readonly of: "linksAt"; readonly rows: RowsQuery; readonly field: string };

export interface RowOrder {
  readonly rows: RowsQuery;
  readonly by: readonly string[];
}

export interface Stretch {
  readonly start: number;
  readonly count: number;
}

const givenBy = ({ inputs }: Steps, at: number, given: Sql): Sql => sql`
  SELECT ${given}, ${at} AS steps, input.place AS inputPlace
  FROM (${membersOf(inputs)}) input`;

const rowsGivenBy = (steps: Steps, at: number, column: "row" | "success"): Sql => sql`
  ${givenBy(steps, at, verbatim(`given.${column} AS link, given.position AS position`))}
  JOIN kept.outcome_rows given ON given.mapping = ${steps.mapping} AND given.input = input.link`;

const failuresGivenBy = (steps: Steps, at: number): Sql => sql`
  ${givenBy(steps, at, verbatim("outcome.failure AS link, 0 AS position"))}
  JOIN kept.outcomes outcome ON outcome.mapping = ${steps.mapping} AND outcome.input = input.link
  WHERE outcome.failure IS NOT NULL`;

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

const rowLink = verbatim("row.link");

const valueHeldUnder = (row: Sql, field: string): Sql =>
  sql`(SELECT held.value FROM kept.row_values held WHERE held.row = ${row} AND held.field = ${field})`;

function membersOf(query: MemberQuery): Sql {
  switch (query.of) {
    case "blobs":
      return firstBlobs(query.blobCount);
    case "listed":
      return sql`SELECT value AS link, key AS place FROM json_each(${JSON.stringify([...query.links])})`;
    case "outcomeRows":
      return firstGivenAmong([rowsGivenBy(query.steps, 0, "row")]);
    case "rowsWhere":
      return sql`
        SELECT row.link AS link, row.place AS place
        FROM (${membersOf(query.rows)}) row
        WHERE ${valueHeldUnder(rowLink, query.field)} = ${query.value}`;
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
        JOIN kept.row_values held ON held.row = row.link AND held.field = ${query.field}
        GROUP BY held.value`;
  }
}

const stretchOf = (stretch: Stretch | undefined): Sql =>
  stretch === undefined ? verbatim("") : sql`LIMIT ${stretch.count} OFFSET ${stretch.start}`;

function membersInOrder({ rows, by }: RowOrder): Sql {
  // why: rows that hold the same under every field of `by` go by their links, so no two are at one place.
  const order = joined([...by.map((field) => valueHeldUnder(rowLink, field)), rowLink], ", ");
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
  readonly success: Link<unknown>;
  readonly valuesByField: ReadonlyMap<string, FieldValue>;
}

export type KeptOutcome = { readonly rows: readonly KeptRow[] } | { readonly failure: Link<unknown> };

function* statementsKeepingObjects(objects: ReadonlyMap<Link<unknown>, Uint8Array>): Iterable<Sql> {
  for (const [link, bytes] of objects) yield sql`INSERT OR IGNORE INTO kept.objects VALUES (${link}, ${bytes})`;
}

function* statementsKeeping(
  mapping: Link<unknown>,
  input: Link<unknown>,
  outcome: KeptOutcome,
  objects: ReadonlyMap<Link<unknown>, Uint8Array>,
): Iterable<Sql> {
  const failure = "failure" in outcome ? outcome.failure : null;
  const rows = "rows" in outcome ? outcome.rows : [];
  yield sql`DELETE FROM kept.outcome_rows WHERE mapping = ${mapping} AND input = ${input}`;
  yield* statementsKeepingObjects(objects);
  yield sql`INSERT OR REPLACE INTO kept.outcomes VALUES (${mapping}, ${input}, ${failure})`;
  for (const [position, { row, success, valuesByField }] of rows.entries()) {
    yield sql`INSERT INTO kept.outcome_rows VALUES (${mapping}, ${input}, ${position}, ${row}, ${success})`;
    for (const [field, value] of valuesByField)
      yield sql`INSERT OR REPLACE INTO kept.row_values VALUES (${row}, ${field}, ${value})`;
  }
}

export class OutcomesBackend {
  readonly blobs: BlobsBackend;
  readonly #connection: SqliteConnection;

  constructor(blobs: BlobsBackend, database?: SqliteDatabase) {
    this.blobs = blobs;
    this.#connection = blobs.connection;
    this.#connection.attach("kept", database);
    try {
      // why: the outcomes are worked out again of the blobs, so their last commits may be lost with the power.
      // In a log they are synced as SQLite copies the log into the file, and not one by one.
      const [journal] = this.#run(sql`PRAGMA kept.journal_mode = WAL`);
      // why: with a journal and not a log, SQLite that syncs less may leave the file damaged once the power
      // is lost, and a damaged file may fail to open, with nothing read again.
      if (journal?.journal_mode === "wal") this.#run(sql`PRAGMA kept.synchronous = NORMAL`);
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS kept.outcomes (
          mapping TEXT NOT NULL,
          input TEXT NOT NULL,
          failure TEXT,
          PRIMARY KEY (mapping, input)
        ) WITHOUT ROWID`);
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS kept.outcome_rows (
          mapping TEXT NOT NULL,
          input TEXT NOT NULL,
          position INTEGER NOT NULL,
          row TEXT NOT NULL,
          success TEXT NOT NULL,
          PRIMARY KEY (mapping, input, position)
        ) WITHOUT ROWID`);
      this.#run(
        sql`CREATE TABLE IF NOT EXISTS kept.objects (link TEXT PRIMARY KEY, bytes BLOB NOT NULL) WITHOUT ROWID`,
      );
      this.#run(sql`
        CREATE TABLE IF NOT EXISTS kept.row_values (
          row TEXT NOT NULL,
          field TEXT NOT NULL,
          value NOT NULL,
          PRIMARY KEY (row, field)
        ) WITHOUT ROWID`);
    } catch (error) {
      // why: the connection stays open with the blobs, so the database is detached for one to be attached once it is mended.
      this.#run(sql`DETACH DATABASE kept`);
      throw error;
    }
  }

  async keptObjectAt(link: Link<unknown>): Promise<Uint8Array | undefined> {
    const [object] = this.#run(sql`SELECT bytes FROM kept.objects WHERE link = ${link}`);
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

  async objectsOf(query: RowsQuery | ResultsQuery): Promise<KeptObject[]> {
    return this.#objectsAmong(membersOf(query));
  }

  async rowsInOrder(order: RowOrder, stretch?: Stretch): Promise<KeptObject[]> {
    return this.#objectsAmong(membersInOrder(order), stretch);
  }

  async inputsLackingOutcome({ inputs, mapping }: Steps): Promise<Link<unknown>[]> {
    const lacking = this.#run(sql`
      SELECT input.link
      FROM (${membersOf(inputs)}) input
      WHERE NOT EXISTS (
        SELECT 1 FROM kept.outcomes outcome WHERE outcome.mapping = ${mapping} AND outcome.input = input.link
      )
      ORDER BY input.place`);
    return lacking.map(({ link }) => link as Link<unknown>);
  }

  /**
   * must: `objects` holds each row and result of `outcome` with the blobs of its schema, so that
   * the closure of each is whole between the two files.
   */
  async keep(
    mapping: Link<unknown>,
    input: Link<unknown>,
    outcome: KeptOutcome,
    objects: ReadonlyMap<Link<unknown>, Uint8Array>,
  ): Promise<void> {
    runInTransactionOn(this.#connection, statementsKeeping(mapping, input, outcome, objects));
  }

  /**
   * must: `objects` holds the blobs of the schema of each, and what each links to besides is kept
   * already or is a blob of the store.
   */
  async keepObjects(objects: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<void> {
    runInTransactionOn(this.#connection, statementsKeepingObjects(objects));
  }

  #objectsAmong(members: Sql, stretch?: Stretch): KeptObject[] {
    const objects = this.#run(sql`
      SELECT member.link, object.bytes
      FROM (${members}) member
      LEFT JOIN kept.objects object ON object.link = member.link
      ORDER BY member.place
      ${stretchOf(stretch)}`);
    return objects.map(({ link, bytes }) => {
      if (bytes === null) throw new Error(`an outcome kept gives ${link}, and no bytes are kept for it`);
      return { link: link as Link<unknown>, bytes: bytes as Uint8Array };
    });
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.#connection, statement);
  }
}
