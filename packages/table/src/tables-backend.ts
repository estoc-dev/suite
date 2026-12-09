import {
  decodeValue,
  type EncodedObject,
  encodeObject,
  encodeValue,
  type Link,
  LinkValue,
  memberOf,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import type { RowsExpression } from "@estoc/query";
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
} from "@estoc/store/sqlite";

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

/** why: a link is kept as a field that holds it is, so the two are equal in a statement. */
const sourceOf = (link: Link<unknown>): Uint8Array => encodeValue(new LinkValue(link));

const sqlMaking = (rowSchema: Schema): Sql => sql`
  CREATE TABLE IF NOT EXISTS ${nameOf(rowSchema)} (
    _source BLOB PRIMARY KEY,
    _place INTEGER NOT NULL
    ${columnsOf(rowSchema, (fieldName) => sql`, ${quoted(fieldName)} BLOB`)}
  ) WITHOUT ROWID`;

function sqlPlacing<F extends ValueMap>(rowSchema: Schema<F>, { object, place }: PlacedObject<F>): Sql {
  const values = fieldNamesOf(rowSchema).map((fieldName) => {
    const value = memberOf(object.data, fieldName);
    return value === undefined ? null : encodeValue(value);
  });
  return sql`
    INSERT OR IGNORE INTO ${nameOf(rowSchema)} (_source, _place ${columnsOf(rowSchema, (fieldName) => sql`, ${quoted(fieldName)}`)})
    VALUES (${sourceOf(object.link)}, ${place} ${joined(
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
  const rows = sqlRowsOf(expression.rows, blobCount);
  // why: a value is compared as a field holds it, so the two are equal in a statement.
  if (expression.of === "rowsWhere")
    return sql`
      SELECT * FROM (${rows}) compared
      WHERE compared.${quoted(expression.field)} = ${encodeValue(expression.value)}`;
  const columns = expression.taken.map(([rowField, taken]) => {
    const column = taken.take === "link" ? sql`_source` : quoted(taken.name);
    return sql`read.${column} AS ${quoted(rowField)}`;
  });
  // why: a row is the object its fields are written to, so rows that hold the same under each field are one row.
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM (${rows}) read`;
}

function dataOf(rowSchema: Schema, kept: Record<string, SqliteValue>): ValueMap {
  const members = fieldNamesOf(rowSchema).flatMap((fieldName) => {
    const value = kept[fieldName];
    return value instanceof Uint8Array ? [[fieldName, decodeValue(value)] as const] : [];
  });
  return Object.fromEntries(members);
}

function rowOf(rowSchema: Schema, kept: Record<string, SqliteValue>): Row {
  const source = decodeValue(kept._source as Uint8Array);
  if (!(source instanceof LinkValue)) throw new Error("the source of a row is a link");
  return { source: source.link, data: dataOf(rowSchema, kept) };
}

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
    return this.#inOrder(rows, blobCount, [...by, "_source"], stretch).map((row) => rowOf(rows.rowSchema, row));
  }

  /** must: fill every table that `rows` read with the first `blobCount` blobs before. */
  rowsInOrder(rows: RowsExpression, blobCount: number, by: readonly string[], stretch?: Stretch): ValueMap[] {
    // why: rows that are equal in the fields asked for go by the others, so two that read the same come in one order.
    const others = fieldNamesOf(rows.rowSchema).filter((fieldName) => !by.includes(fieldName));
    return this.#inOrder(rows, blobCount, [...by, ...others], stretch).map((row) => dataOf(rows.rowSchema, row));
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
