import type { Link } from "@estoc/object";
import type { FieldsJoined, OrderingField } from "@estoc/query";
import { firstBlobs } from "@estoc/store";
import {
  attachDerivedDatabase,
  joined,
  limitOf,
  runInTransactionOn,
  runOn,
  type Sql,
  type SqliteConnection,
  type SqliteDatabase,
  type SqliteValue,
  Stretch,
  sql,
  verbatim,
} from "@estoc/store/sqlite";
import type { FieldValue } from "./field-value.ts";

export { Stretch };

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

export interface RowsLinkingAmongQuery {
  readonly of: "rowsLinkingAmong";
  readonly rows: RowsQuery;
  readonly field: string;
  readonly members: MemberQuery;
}

export interface RowsWithinQuery {
  readonly of: "rowsWithin";
  readonly rows: RowsQuery;
  readonly field: string;
  readonly start: number;
  readonly end: number;
}

export interface RowsAtMostQuery {
  readonly of: "rowsAtMost";
  readonly rows: RowsQuery;
  readonly field: string;
  readonly boundField: string;
}

export interface RowsLackingQuery {
  readonly of: "rowsLacking";
  readonly rows: RowsQuery;
  readonly field: string;
}

/** must: where it stands for rows, each link is that of a row kept with what it holds under its fields. */
export interface ListedQuery {
  readonly of: "listed";
  readonly links: ReadonlySet<Link<unknown>>;
}

export type RowsQuery =
  | OutcomeRowsQuery
  | ListedQuery
  | RowsWhereQuery
  | RowsWithinQuery
  | RowsAtMostQuery
  | RowsLackingQuery
  | RowsUnionQuery
  | RowsLinkingAmongQuery;

export interface ResultsQuery {
  readonly of: "results";
  readonly rows: RowsQuery;
}

export type MemberQuery =
  | { readonly of: "blobs"; readonly blobCount: number }
  | RowsQuery
  | ResultsQuery
  | { readonly of: "linksAt"; readonly rows: RowsQuery; readonly field: string };

export type LinksOfSides<R = Link<unknown>> = readonly [left: Link<unknown>, right: R];

export interface RowOrder {
  readonly rows: RowsQuery;
  readonly by: readonly OrderingField[];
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

// why: rows that no step gave have no results, and a statement puts together one or more of what steps gave.
const firstGivenAmong = (given: readonly Sql[]): Sql =>
  given.length === 0
    ? sql`SELECT NULL AS link, NULL AS place WHERE 0`
    : firstAmong(given, "steps, inputPlace, position");

function stepsOf(query: RowsQuery): readonly Steps[] {
  switch (query.of) {
    case "outcomeRows":
      return [query.steps];
    case "listed":
      return [];
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
    case "rowsLinkingAmong":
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
    case "rowsWithin":
      return sql`
        SELECT row.link AS link, row.place AS place
        FROM (${membersOf(query.rows)}) row
        JOIN kept.row_values held ON held.row = row.link AND held.field = ${query.field}
        WHERE held.value >= ${query.start} AND held.value < ${query.end}`;
    case "rowsAtMost":
      return sql`
        SELECT row.link AS link, row.place AS place
        FROM (${membersOf(query.rows)}) row
        JOIN kept.row_values held ON held.row = row.link AND held.field = ${query.field}
        JOIN kept.row_values bound ON bound.row = row.link AND bound.field = ${query.boundField}
        WHERE held.value <= bound.value`;
    case "rowsLacking":
      return sql`
        SELECT row.link AS link, row.place AS place
        FROM (${membersOf(query.rows)}) row
        WHERE ${valueHeldUnder(rowLink, query.field)} IS NULL`;
    case "rowsLinkingAmong":
      return sql`
        SELECT row.link AS link, row.place AS place
        FROM (${membersOf(query.rows)}) row
        WHERE ${valueHeldUnder(rowLink, query.field)} IN (SELECT linked.link FROM (${membersOf(query.members)}) linked)`;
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

const rowsWithValuesOf = (rows: RowsQuery, fields: readonly string[]): Sql => sql`
  SELECT row.link AS link, row.place AS place${joined(
    fields.map((field, at) => sql`, ${valueHeldUnder(rowLink, field)} AS ${verbatim(`value${at}`)}`),
    "",
  )}
  FROM (${membersOf(rows)}) row`;

function sidesHoldingSame(left: RowsQuery, right: RowsQuery, same: FieldsJoined, join: "JOIN" | "LEFT JOIN"): Sql {
  const [fields, rightFields] = [same.map(([field]) => field), same.map(([, rightField]) => rightField)];
  const holdingSame = same.map((_, at) => verbatim(`rightRow.value${at} = leftRow.value${at}`));
  // why: in the order of the rows on the left, and under each in that of those on the right, so the sides come alike each time.
  return sql`
    SELECT leftRow.link AS left, rightRow.link AS right
    FROM (${rowsWithValuesOf(left, fields)}) leftRow
    ${verbatim(join)} (${rowsWithValuesOf(right, rightFields)}) rightRow ON ${joined(holdingSame, " AND ")}
    ORDER BY leftRow.place, rightRow.place`;
}

function membersInOrder({ rows, by }: RowOrder): Sql {
  // why: rows that hold the same under every field of `by` go by their links, so which of them is first is the same each time they are read.
  const values = by.map(({ field, direction }) =>
    direction === "descending" ? sql`${valueHeldUnder(rowLink, field)} DESC` : valueHeldUnder(rowLink, field),
  );
  const order = joined([...values, rowLink], ", ");
  return sql`
    SELECT row.link AS link, row_number() OVER (ORDER BY ${order}) AS place
    FROM (${membersOf(rows)}) row`;
}

export interface KeptObject {
  readonly link: Link<unknown>;
  readonly bytes: Uint8Array;
}

export interface RowWithValues {
  readonly row: Link<unknown>;
  readonly valuesByField: ReadonlyMap<string, FieldValue>;
}

export interface KeptRow extends RowWithValues {
  readonly success: Link<unknown>;
}

export type KeptOutcome = { readonly rows: readonly KeptRow[] } | { readonly failure: Link<unknown> };

function* sqlKeepingObjects(objects: ReadonlyMap<Link<unknown>, Uint8Array>): Iterable<Sql> {
  for (const [link, bytes] of objects) yield sql`INSERT OR IGNORE INTO kept.objects VALUES (${link}, ${bytes})`;
}

function* sqlKeepingValues({ row, valuesByField }: RowWithValues): Iterable<Sql> {
  for (const [field, value] of valuesByField)
    yield sql`INSERT OR REPLACE INTO kept.row_values VALUES (${row}, ${field}, ${value})`;
}

function* sqlKeepingRows(
  rows: readonly RowWithValues[],
  objects: ReadonlyMap<Link<unknown>, Uint8Array>,
): Iterable<Sql> {
  yield* sqlKeepingObjects(objects);
  for (const row of rows) yield* sqlKeepingValues(row);
}

function* sqlKeeping(
  mapping: Link<unknown>,
  input: Link<unknown>,
  outcome: KeptOutcome,
  objects: ReadonlyMap<Link<unknown>, Uint8Array>,
): Iterable<Sql> {
  const failure = "failure" in outcome ? outcome.failure : null;
  const rows = "rows" in outcome ? outcome.rows : [];
  yield sql`DELETE FROM kept.outcome_rows WHERE mapping = ${mapping} AND input = ${input}`;
  yield* sqlKeepingObjects(objects);
  yield sql`INSERT OR REPLACE INTO kept.outcomes VALUES (${mapping}, ${input}, ${failure})`;
  for (const [position, row] of rows.entries()) {
    yield sql`INSERT INTO kept.outcome_rows VALUES (${mapping}, ${input}, ${position}, ${row.row}, ${row.success})`;
    yield* sqlKeepingValues(row);
  }
}

export class OutcomesBackend {
  readonly #connection: SqliteConnection;

  /** must: `connection` is that of the blobs whose outcomes are kept. */
  constructor(connection: SqliteConnection, database?: SqliteDatabase) {
    this.#connection = connection;
    attachDerivedDatabase(connection, "kept", database, [
      sql`
        CREATE TABLE IF NOT EXISTS kept.outcomes (
          mapping TEXT NOT NULL,
          input TEXT NOT NULL,
          failure TEXT,
          PRIMARY KEY (mapping, input)
        ) WITHOUT ROWID`,
      sql`
        CREATE TABLE IF NOT EXISTS kept.outcome_rows (
          mapping TEXT NOT NULL,
          input TEXT NOT NULL,
          position INTEGER NOT NULL,
          row TEXT NOT NULL,
          success TEXT NOT NULL,
          PRIMARY KEY (mapping, input, position)
        ) WITHOUT ROWID`,
      sql`CREATE TABLE IF NOT EXISTS kept.objects (link TEXT PRIMARY KEY, bytes BLOB NOT NULL) WITHOUT ROWID`,
      sql`
        CREATE TABLE IF NOT EXISTS kept.row_values (
          row TEXT NOT NULL,
          field TEXT NOT NULL,
          value NOT NULL,
          PRIMARY KEY (row, field)
        ) WITHOUT ROWID`,
    ]);
  }

  async keptObjectAt(link: Link<unknown>): Promise<Uint8Array | undefined> {
    const [object] = this.#run(sql`SELECT bytes FROM kept.objects WHERE link = ${link}`);
    return object?.bytes as Uint8Array | undefined;
  }

  async linksOf(query: MemberQuery, stretch?: Stretch): Promise<Link<unknown>[]> {
    const members = this.#run(sql`SELECT link FROM (${membersOf(query)}) ORDER BY place ${limitOf(stretch)}`);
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
    runInTransactionOn(this.#connection, sqlKeeping(mapping, input, outcome, objects));
  }

  async sidesHoldingSame(left: RowsQuery, right: RowsQuery, same: FieldsJoined): Promise<LinksOfSides[]> {
    const sides = this.#run(sidesHoldingSame(left, right, same, "JOIN"));
    return sides.map(({ left, right }) => [left as Link<unknown>, right as Link<unknown>]);
  }

  async sidesLeftJoinedHoldingSame(
    left: RowsQuery,
    right: RowsQuery,
    same: FieldsJoined,
  ): Promise<LinksOfSides<Link<unknown> | undefined>[]> {
    const sides = this.#run(sidesHoldingSame(left, right, same, "LEFT JOIN"));
    return sides.map(({ left, right }) => [left as Link<unknown>, (right ?? undefined) as Link<unknown> | undefined]);
  }

  /**
   * must: `objects` holds the blobs of the schema of each, and what each links to besides is kept
   * already or is a blob of the store.
   */
  async keepObjects(objects: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<void> {
    runInTransactionOn(this.#connection, sqlKeepingObjects(objects));
  }

  /**
   * - why: the rows are kept as the outcome of no step, for rows that are worked out of all the rows
   *   of a source and so of no one blob.
   * - must: `objects` holds each of `rows`, and is as `keepObjects` takes it.
   */
  async keepRows(rows: readonly RowWithValues[], objects: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<void> {
    runInTransactionOn(this.#connection, sqlKeepingRows(rows, objects));
  }

  #objectsAmong(members: Sql, stretch?: Stretch): KeptObject[] {
    const objects = this.#run(sql`
      SELECT member.link, object.bytes
      FROM (${members}) member
      LEFT JOIN kept.objects object ON object.link = member.link
      ORDER BY member.place
      ${limitOf(stretch)}`);
    return objects.map(({ link, bytes }) => {
      if (bytes === null) throw new Error(`an outcome kept gives ${link}, and no bytes are kept for it`);
      return { link: link as Link<unknown>, bytes: bytes as Uint8Array };
    });
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.#connection, statement);
  }
}
