import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  memberOf,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import {
  fieldsOrderingRows,
  fieldValueOf,
  type MembersExpression,
  type RowsExpression,
  type RowsUnion,
  type TakenValue,
  valueKeptAs,
} from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { firstBlobs } from "@estoc/store";
import {
  attachDerivedDatabase,
  joined,
  quoted,
  runInTransactionOn,
  runOn,
  type Sql,
  type SqliteConnection,
  type SqliteDatabase,
  type SqliteValue,
  sql,
  verbatim,
} from "@estoc/store/sqlite";
import { givesObjects, holdsColumnOf, isMembers, refuseRowsOfFunction } from "./expression.ts";

export interface Row {
  readonly source: Link<unknown>;
  readonly data: ValueMap;
}

export interface PlacedObject<F extends ValueMap> {
  readonly object: EncodedObject<F>;
  /** why: its count among the blobs in their order and not its rowid, since a snapshot is of a count of blobs. */
  readonly place: number;
}

const rowsOfSchemaSchema = schema("Rows Of Schema", { rows: link<Schema>() });

const definitionOf = (rowSchema: Schema): Link<unknown> =>
  encodeObject(rowsOfSchemaSchema, { rows: new LinkValue(rowSchema.link) }).link;

const nameOf = (rowSchema: Schema): Sql => sql`tables.${quoted(definitionOf(rowSchema))}`;

const fieldNamesOf = ({ document }: Schema): string[] => Object.keys(document.fields);

const columnsOf = (rowSchema: Schema, column: (fieldName: string) => Sql): Sql =>
  joined(fieldNamesOf(rowSchema).map(column), "");

// why: the column of a field is given no type, so that a number, a string and bytes are each kept as what
// they are, and SQLite puts them in the order of their kind.
const sqlMaking = (rowSchema: Schema): Sql => sql`
  CREATE TABLE IF NOT EXISTS ${nameOf(rowSchema)} (
    _source TEXT PRIMARY KEY,
    _place INTEGER NOT NULL
    ${columnsOf(rowSchema, (fieldName) => sql`, ${quoted(fieldName)}`)}
  ) WITHOUT ROWID`;

function sqlPlacing<F extends ValueMap>(rowSchema: Schema<F>, { object, place }: PlacedObject<F>): Sql {
  const values = fieldNamesOf(rowSchema).map((fieldName) => {
    const value = memberOf(object.data, fieldName);
    return value === undefined ? null : fieldValueOf(rowSchema, fieldName, value);
  });
  return sql`
    INSERT OR IGNORE INTO ${nameOf(rowSchema)} (_source, _place ${columnsOf(rowSchema, (fieldName) => sql`, ${quoted(fieldName)}`)})
    VALUES (${object.link}, ${place} ${joined(
      values.map((value) => sql`, ${value}`),
      "",
    )})`;
}

const linksOfBlobsDefinition = encodeObject(schema("Links Of Blobs", {}), {}).link;

/**
 * why: a link is kept with no place of the blob that holds it. A snapshot holds the closure of each
 * of its blobs, so what is reached of one of them is of the snapshot, whatever the table was filled with since.
 */
const sqlMakingLinks = sql`
  CREATE TABLE IF NOT EXISTS tables.links (
    blob TEXT NOT NULL,
    link TEXT NOT NULL,
    PRIMARY KEY (blob, link)
  ) WITHOUT ROWID`;

function* sqlFilling(definition: Link<unknown>, blobCount: number, kept: Iterable<Sql>): Iterable<Sql> {
  // why: the count goes first, so the transaction starts by writing and waits for another connection that
  // is writing to the file; one that starts by reading is refused as it comes to write.
  yield sql`
    INSERT INTO tables.filled VALUES (${definition}, ${blobCount})
    ON CONFLICT (definition) DO UPDATE SET blobCount = max(blobCount, excluded.blobCount)`;
  yield* kept;
}

function* sqlPlacingEach<F extends ValueMap>(
  rowSchema: Schema<F>,
  placedObjects: Iterable<PlacedObject<F>>,
): Iterable<Sql> {
  yield sqlMaking(rowSchema);
  for (const placedObject of placedObjects) yield sqlPlacing(rowSchema, placedObject);
}

function* sqlKeepingLinks(linksByBlob: ReadonlyMap<Link<unknown>, Iterable<Link<unknown>>>): Iterable<Sql> {
  yield sqlMakingLinks;
  for (const [blob, links] of linksByBlob)
    for (const link of links) yield sql`INSERT OR IGNORE INTO tables.links VALUES (${blob}, ${link})`;
}

const columnNamesOf = (union: RowsUnion<RowsExpression>): string[] => [
  ...(givesObjects(union) ? ["_source"] : []),
  ...fieldNamesOf(union.rowSchema),
];

type Side = "left" | "right";

type JoinedRows = Extract<RowsExpression, { readonly of: "rowsJoinedAt" }>;

type OrderedRows = Extract<RowsExpression, { readonly of: "rowsOrderedBy" }>;

const columnNameOn = (linkName: string, fieldName: string): string => `${linkName}.${fieldName}`;

function columnTakenBy(taken: TakenValue): Sql {
  if (taken.take === "link") return sql`_source`;
  return quoted(taken.take === "field" ? taken.name : columnNameOn(taken.link, taken.name));
}

/**
 * why: the fields of a row linked to go beside its link, so what takes a field of it reads it of the
 * same statement. A link that the statement has not is left out, and so is a field of the row
 * linked to that is one.
 */
function columnsLinkedAt(linkName: string, rows: RowsExpression, row: Sql): Sql[] {
  const fieldNames = fieldNamesOf(rows.rowSchema).filter((fieldName) => holdsColumnOf(rows, fieldName));
  return [
    ...(givesObjects(rows) ? [sql`${row}._source AS ${quoted(linkName)}`] : []),
    ...fieldNames.map((fieldName) => sql`${row}.${quoted(fieldName)} AS ${quoted(columnNameOn(linkName, fieldName))}`),
  ];
}

function sqlRowsJoined(expression: JoinedRows, blobCount: number): Sql {
  const { left, field, reach, right } = expression;
  const columnsOf = (rows: RowsExpression, side: Side) => columnsLinkedAt(side, rows, verbatim(`${side}Row`));
  const [leftRows, linked] = [sqlRowsOf(left, blobCount), sql`leftRow.${quoted(field)}`];
  const columns = [
    ...columnsOf(left, "left"),
    ...(isMembers(right) ? [sql`rightRow._source AS "right"`] : columnsOf(right, "right")),
  ];
  const rightRows = isMembers(right) ? sqlMembersOf(right, blobCount) : sqlRowsOf(right, blobCount);
  if (reach === "itself")
    return sql`
      SELECT ${joined(columns, ", ")}
      FROM (${leftRows}) leftRow
      JOIN (${rightRows}) rightRow ON rightRow._source = ${linked}`;
  return sql`
    SELECT ${joined(columns, ", ")}
    FROM (${leftRows}) leftRow
    JOIN (${reach === "links" ? sqlLinksOfBlobs : sqlClosuresLinkedAt(leftRows, field)}) reached ON reached.blob = ${linked}
    JOIN (${rightRows}) rightRow ON rightRow._source = reached.link`;
}

const sqlLinksOfBlobs = sql`SELECT blob, link FROM tables.links`;

const sqlClosuresLinkedAt = (rows: Sql, field: string): Sql => sql`
  WITH RECURSIVE closure (blob, link) AS (
    SELECT linking.${quoted(field)}, linking.${quoted(field)} FROM (${rows}) linking
    UNION
    SELECT closure.blob, held.link FROM closure JOIN tables.links held ON held.blob = closure.link
  )
  SELECT blob, link FROM closure`;

/**
 * - must: each field of the rows put in order is read, so that no two of them are at one index.
 * - why: the link goes last, as the root schema holds the same under every field as an object written to it does.
 */
function sqlRowsOrdered({ rows, by }: OrderedRows, blobCount: number): Sql {
  const columnNames = [...fieldsOrderingRows(rows.rowSchema, by), ...(givesObjects(rows) ? ["_source"] : [])];
  // why: a column is named with its table, as SQLite may take a name in quotes that no column has for a string.
  const order = joined(
    columnNames.map((columnName) => sql`ordered.${quoted(columnName)}`),
    ", ",
  );
  const columns = [
    sql`row_number() OVER (ORDER BY ${order}) - 1 AS "index"`,
    ...columnsLinkedAt("row", rows, verbatim("ordered")),
  ];
  return sql`SELECT ${joined(columns, ", ")} FROM (${sqlRowsOf(rows, blobCount)}) ordered`;
}

function sqlMembersOf(members: MembersExpression, blobCount: number): Sql {
  if (members.of === "blobs") return sql`SELECT link AS _source FROM (${firstBlobs(blobCount)})`;
  return sql`
    SELECT DISTINCT linking.${quoted(members.field)} AS _source
    FROM (${sqlRowsOf(members.rows, blobCount)}) linking`;
}

function sqlRowsOf(expression: RowsExpression, blobCount: number): Sql {
  if (expression.of === "rowsOf") {
    const { members, rowSchema } = expression;
    const held = sql`SELECT * FROM ${nameOf(rowSchema)} WHERE _place <= ${blobCount}`;
    if (members.of === "blobs") return held;
    return sql`
      SELECT * FROM (${held}) linked
      WHERE linked._source IN (SELECT _source FROM (${sqlMembersOf(members, blobCount)}))`;
  }
  if (expression.of === "rowsUnion") {
    // why: a union takes its columns by their places, and rows taken of others have theirs in the order they were told.
    const columns = joined(
      columnNamesOf(expression).map((columnName) => sql`united.${quoted(columnName)}`),
      ", ",
    );
    return joined(
      expression.rows.map((rows) => sql`SELECT ${columns} FROM (${sqlRowsOf(rows, blobCount)}) united`),
      " UNION ",
    );
  }
  if (expression.of === "rowsJoinedAt") return sqlRowsJoined(expression, blobCount);
  if (expression.of === "rowsOrderedBy") return sqlRowsOrdered(expression, blobCount);
  if (expression.of === "rowsOfFunction") return refuseRowsOfFunction(expression);
  const rows = sqlRowsOf(expression.rows, blobCount);
  if (expression.of === "rowsWithin") {
    const { field, start, end } = expression;
    return sql`
      SELECT * FROM (${rows}) compared
      WHERE compared.${quoted(field)} >= ${start} AND compared.${quoted(field)} < ${end}`;
  }
  if (expression.of === "rowsWhere") {
    const { rowSchema, field, value } = expression;
    return sql`
      SELECT * FROM (${rows}) compared
      WHERE compared.${quoted(field)} = ${fieldValueOf(rowSchema, field, value)}`;
  }
  const columns = expression.taken.map(([rowField, taken]) => sql`read.${columnTakenBy(taken)} AS ${quoted(rowField)}`);
  // why: a row is the object its fields are written to, so rows that hold the same under each field are one row.
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM (${rows}) read`;
}

function dataOf(rowSchema: Schema, kept: Record<string, SqliteValue>): ValueMap {
  const members = fieldNamesOf(rowSchema).flatMap((fieldName) => {
    const fieldValue = kept[fieldName];
    if (fieldValue === undefined || fieldValue === null) return [];
    return [[fieldName, valueKeptAs(rowSchema, fieldName, fieldValue)] as const];
  });
  return Object.fromEntries(members);
}

const rowOf = (rowSchema: Schema, kept: Record<string, SqliteValue>): Row => ({
  source: kept._source as Link<unknown>,
  data: dataOf(rowSchema, kept),
});

export class TablesBackend {
  readonly #connection: SqliteConnection;

  /** must: `connection` is that of the blobs whose objects the tables hold. */
  constructor(connection: SqliteConnection, database?: SqliteDatabase) {
    this.#connection = connection;
    attachDerivedDatabase(connection, "tables", database, [
      sql`
        CREATE TABLE IF NOT EXISTS tables.filled (
          definition TEXT PRIMARY KEY,
          blobCount INTEGER NOT NULL
        ) WITHOUT ROWID`,
    ]);
  }

  blobCountFilledOf(rowSchema: Schema): number | undefined {
    return this.#blobCountFilledUnder(definitionOf(rowSchema));
  }

  blobCountFilledOfLinks(): number | undefined {
    return this.#blobCountFilledUnder(linksOfBlobsDefinition);
  }

  linksAmongFirst(blobCount: number, skippedBlobCount: number): Link<unknown>[] {
    const blobs = this.#run(
      sql`SELECT link FROM (${firstBlobs(blobCount)}) ORDER BY place LIMIT -1 OFFSET ${skippedBlobCount}`,
    );
    return blobs.map(({ link }) => link as Link<unknown>);
  }

  /**
   * - must: `placedObjects` holds every object of `rowSchema` among the first `blobCount` blobs that is
   *   placed after those its table was found filled with.
   * - why: nothing is read before the write to tell what is lacking. An object is kept once however
   *   often it is placed, and the count only grows, so two that fill the same table leave it whole.
   */
  fill<F extends ValueMap>(rowSchema: Schema<F>, placedObjects: Iterable<PlacedObject<F>>, blobCount: number): void {
    const placed = sqlPlacingEach(rowSchema, placedObjects);
    runInTransactionOn(this.#connection, sqlFilling(definitionOf(rowSchema), blobCount, placed));
  }

  /**
   * must: `linksByBlob` holds, for every blob among the first `blobCount` that is placed after those
   * the links were found filled with, the links it holds.
   */
  fillLinks(linksByBlob: ReadonlyMap<Link<unknown>, Iterable<Link<unknown>>>, blobCount: number): void {
    const kept = sqlKeepingLinks(linksByBlob);
    runInTransactionOn(this.#connection, sqlFilling(linksOfBlobsDefinition, blobCount, kept));
  }

  /**
   * - must: `rows` are objects, each with the link it is kept under.
   * - must: fill every table that `rows` read with the first `blobCount` blobs before.
   */
  objectRowsOf(rows: RowsExpression, blobCount: number): Row[] {
    return this.#run(sqlRowsOf(rows, blobCount)).map((row) => rowOf(rows.rowSchema, row));
  }

  /** must: fill every table that `rows` read with the first `blobCount` blobs before. */
  rowsOf(rows: RowsExpression, blobCount: number): ValueMap[] {
    return this.#run(sqlRowsOf(rows, blobCount)).map((row) => dataOf(rows.rowSchema, row));
  }

  /** must: fill every table that `rows` read with the first `blobCount` blobs before. */
  rowCountOf(rows: RowsExpression, blobCount: number): number {
    const [counted] = this.#run(sql`SELECT count(*) AS rowCount FROM (${sqlRowsOf(rows, blobCount)})`);
    return counted?.rowCount as number;
  }

  #blobCountFilledUnder(definition: Link<unknown>): number | undefined {
    const [filled] = this.#run(sql`SELECT blobCount FROM tables.filled WHERE definition = ${definition}`);
    return filled?.blobCount as number | undefined;
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.#connection, statement);
  }
}
