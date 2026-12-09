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
  fieldValueOf,
  type RowsExpression,
  type RowsJoinedAt,
  type RowsJoinedWhere,
  type RowsUnion,
  type TakenValue,
  valueKeptAs,
} from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { firstBlobs } from "@estoc/store";
import {
  attachDerivedDatabase,
  joined,
  limitOf,
  quoted,
  runInTransactionOn,
  runOn,
  type Sql,
  type SqliteConnection,
  type SqliteDatabase,
  type SqliteValue,
  type Stretch,
  sql,
  verbatim,
} from "@estoc/store/sqlite";
import { givesObjects, holdsColumnOf } from "./expression.ts";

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

function* sqlFilling<F extends ValueMap>(
  rowSchema: Schema<F>,
  placedObjects: Iterable<PlacedObject<F>>,
  blobCount: number,
): Iterable<Sql> {
  // why: the count goes first, so the transaction starts by writing and waits for another connection that
  // is writing to the file; one that starts by reading is refused as it comes to write.
  yield sql`
    INSERT INTO tables.filled VALUES (${definitionOf(rowSchema)}, ${blobCount})
    ON CONFLICT (definition) DO UPDATE SET blobCount = max(blobCount, excluded.blobCount)`;
  yield sqlMaking(rowSchema);
  for (const placedObject of placedObjects) yield sqlPlacing(rowSchema, placedObject);
}

const columnNamesOf = (union: RowsUnion<RowsExpression>): string[] => [
  ...(givesObjects(union) ? ["_source"] : []),
  ...fieldNamesOf(union.rowSchema),
];

type Side = "left" | "right";

const columnNameOn = (linkName: string, fieldName: string): string => `${linkName}.${fieldName}`;

function columnTakenBy(taken: TakenValue): Sql {
  if (taken.take === "link") return sql`_source`;
  return quoted(taken.take === "field" ? taken.name : columnNameOn(taken.link, taken.name));
}

/**
 * why: the fields of each side go beside the two links, so what takes a field of a side reads it of
 * the same statement. A link that the statement has not is left out, and so is a field of a side
 * that is one.
 */
function sqlRowsJoined(
  expression: RowsJoinedAt<RowsExpression> | RowsJoinedWhere<RowsExpression>,
  blobCount: number,
): Sql {
  const columnsOn = (side: Side) => {
    const [rows, row] = [expression[side], verbatim(`${side}Row`)];
    const fieldNames = fieldNamesOf(rows.rowSchema).filter((fieldName) => holdsColumnOf(rows, fieldName));
    return [
      ...(givesObjects(rows) ? [sql`${row}._source AS ${quoted(side)}`] : []),
      ...fieldNames.map((fieldName) => sql`${row}.${quoted(fieldName)} AS ${quoted(columnNameOn(side, fieldName))}`),
    ];
  };
  const linked = expression.of === "rowsJoinedAt" ? sql`_source` : quoted(expression.rightField);
  return sql`
    SELECT ${joined([...columnsOn("left"), ...columnsOn("right")], ", ")}
    FROM (${sqlRowsOf(expression.left, blobCount)}) leftRow
    JOIN (${sqlRowsOf(expression.right, blobCount)}) rightRow
      ON leftRow.${quoted(expression.field)} = rightRow.${linked}`;
}

function sqlRowsOf(expression: RowsExpression, blobCount: number): Sql {
  if (expression.of === "rowsOf") {
    const { members, rowSchema } = expression;
    const held = sql`SELECT * FROM ${nameOf(rowSchema)} WHERE _place <= ${blobCount}`;
    if (members.of === "blobs") return held;
    return sql`
      SELECT * FROM (${held}) linked
      WHERE linked._source IN (
        SELECT linking.${quoted(members.field)} FROM (${sqlRowsOf(members.rows, blobCount)}) linking
      )`;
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
  if (expression.of === "rowsJoinedAt" || expression.of === "rowsJoinedWhere")
    return sqlRowsJoined(expression, blobCount);
  const rows = sqlRowsOf(expression.rows, blobCount);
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
    const [filled] = this.#run(sql`SELECT blobCount FROM tables.filled WHERE definition = ${definitionOf(rowSchema)}`);
    return filled?.blobCount as number | undefined;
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
    runInTransactionOn(this.#connection, sqlFilling(rowSchema, placedObjects, blobCount));
  }

  /**
   * - must: `rows` are objects, each with the link it is kept under.
   * - must: fill every table that `rows` read with the first `blobCount` blobs before.
   */
  objectRowsInOrder(rows: RowsExpression, blobCount: number, by: readonly string[], stretch?: Stretch): Row[] {
    // why: the link goes last, as the root schema holds the same under every field as an object written to it does.
    return this.#inOrder(rows, blobCount, [...by, "_source"], stretch).map((row) => rowOf(rows.rowSchema, row));
  }

  /**
   * - must: fill every table that `rows` read with the first `blobCount` blobs before.
   * - must: `by` names every field of the rows, so that no two of them are at one place.
   */
  rowsInOrder(rows: RowsExpression, blobCount: number, by: readonly string[], stretch?: Stretch): ValueMap[] {
    return this.#inOrder(rows, blobCount, by, stretch).map((row) => dataOf(rows.rowSchema, row));
  }

  /** must: fill every table that `rows` read with the first `blobCount` blobs before. */
  rowCountOf(rows: RowsExpression, blobCount: number): number {
    const [counted] = this.#run(sql`SELECT count(*) AS rowCount FROM (${sqlRowsOf(rows, blobCount)})`);
    return counted?.rowCount as number;
  }

  #inOrder(
    rows: RowsExpression,
    blobCount: number,
    by: readonly string[],
    stretch?: Stretch,
  ): Record<string, SqliteValue>[] {
    // why: a column is named with its table, as SQLite may take a name in quotes that no column has for a string.
    const order = joined(
      by.map((columnName) => sql`row.${quoted(columnName)}`),
      ", ",
    );
    return this.#run(sql`
      SELECT * FROM (${sqlRowsOf(rows, blobCount)}) row
      ORDER BY ${order}
      ${limitOf(stretch)}`);
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.#connection, statement);
  }
}
