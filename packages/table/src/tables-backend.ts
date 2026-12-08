import {
  decodeValue,
  type EncodedObject,
  encodeValue,
  type Link,
  LinkValue,
  memberOf,
  type ValueMap,
} from "@estoc/object";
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
import { Query, type QueryPart } from "./query.ts";
import { Table } from "./table.ts";

type Rows = Table<ValueMap> | Query<ValueMap>;

export interface Row {
  readonly source: Link<unknown>;
  readonly data: ValueMap;
}

export interface PlacedObject<F extends ValueMap> {
  readonly object: EncodedObject<F>;
  /** why: its count among the blobs in their order and not its rowid, since a snapshot is of a count of blobs. */
  readonly place: number;
}

const nameOf = ({ definition }: Table<ValueMap>): Sql => sql`tables.${quoted(definition.link)}`;

const fieldNamesOf = ({ rowSchema }: Rows): string[] => Object.keys(rowSchema.document.fields);

const columnsOf = (table: Table<ValueMap>, column: (fieldName: string) => Sql): Sql =>
  joined(fieldNamesOf(table).map(column), "");

/** why: a link is kept as a field that holds it is, so the two are equal in a statement. */
const sourceOf = (link: Link<unknown>): Uint8Array => encodeValue(new LinkValue(link));

const sqlMaking = (table: Table<ValueMap>): Sql => sql`
  CREATE TABLE IF NOT EXISTS ${nameOf(table)} (
    _source BLOB PRIMARY KEY,
    _place INTEGER NOT NULL
    ${columnsOf(table, (fieldName) => sql`, ${quoted(fieldName)} BLOB`)}
  ) WITHOUT ROWID`;

function sqlPlacing<F extends ValueMap>(table: Table<F>, { object, place }: PlacedObject<F>): Sql {
  const values = fieldNamesOf(table).map((fieldName) => {
    const value = memberOf(object.data, fieldName);
    return value === undefined ? null : encodeValue(value);
  });
  return sql`
    INSERT OR IGNORE INTO ${nameOf(table)} (_source, _place ${columnsOf(table, (fieldName) => sql`, ${quoted(fieldName)}`)})
    VALUES (${sourceOf(object.link)}, ${place} ${joined(
      values.map((value) => sql`, ${value}`),
      "",
    )})`;
}

function* sqlFilling<F extends ValueMap>(
  table: Table<F>,
  placedObjects: Iterable<PlacedObject<F>>,
  blobCount: number,
): Iterable<Sql> {
  // why: the count goes first, so the transaction starts by writing and waits for another connection that
  // is writing to the file; one that starts by reading is refused as it comes to write.
  yield sql`
    INSERT INTO tables.filled VALUES (${table.definition.link}, ${blobCount})
    ON CONFLICT (definition) DO UPDATE SET blobCount = max(blobCount, excluded.blobCount)`;
  yield sqlMaking(table);
  for (const placedObject of placedObjects) yield sqlPlacing(table, placedObject);
}

function sqlOfPart(part: QueryPart, blobCount: number): Sql {
  if (part instanceof Table || part instanceof Query) return sql`(${sqlRowsOf(part, blobCount)})`;
  // why: a value is bound as a field holds it, so the two are equal in a statement.
  return sql`${encodeValue(part)}`;
}

function sqlRowsOf(rows: Rows, blobCount: number): Sql {
  if (rows instanceof Table) return sql`SELECT * FROM ${nameOf(rows)} WHERE _place <= ${blobCount}`;
  const text = joined(
    rows.texts.flatMap((text, at) => {
      const part = rows.parts[at - 1];
      return part === undefined ? [verbatim(text)] : [sqlOfPart(part, blobCount), verbatim(text)];
    }),
    "",
  );
  const fields = joined(
    fieldNamesOf(rows).map((fieldName) => sql`selected.${quoted(fieldName)}`),
    ", ",
  );
  // why: a row is the object its fields are written to, so rows of the same fields are one row, and a query
  // put into another gives there what it gives read alone, whatever else its text selects.
  return sql`SELECT DISTINCT ${fields} FROM (${text}) selected`;
}

function dataOf(rows: Rows, kept: Record<string, SqliteValue>): ValueMap {
  const members = fieldNamesOf(rows).flatMap((fieldName) => {
    const value = kept[fieldName];
    if (value === null) return [];
    if (!(value instanceof Uint8Array)) throw new Error(`a row holds under ${fieldName} no value written to bytes`);
    return [[fieldName, decodeValue(value)] as const];
  });
  return Object.fromEntries(members);
}

function rowOf(table: Table<ValueMap>, kept: Record<string, SqliteValue>): Row {
  const source = decodeValue(kept._source as Uint8Array);
  if (!(source instanceof LinkValue)) throw new Error("the source of a row is a link");
  return { source: source.link, data: dataOf(table, kept) };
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

  blobCountFilledOf(table: Table<ValueMap>): number | undefined {
    const [filled] = this.#run(sql`SELECT blobCount FROM tables.filled WHERE definition = ${table.definition.link}`);
    return filled?.blobCount as number | undefined;
  }

  linksAmongFirst(blobCount: number, skippedBlobCount: number): Link<unknown>[] {
    const blobs = this.#run(
      sql`SELECT link FROM (${firstBlobs(blobCount)}) ORDER BY place LIMIT -1 OFFSET ${skippedBlobCount}`,
    );
    return blobs.map(({ link }) => link as Link<unknown>);
  }

  /**
   * - must: `placedObjects` holds every object of the table among the first `blobCount` blobs that is
   *   placed after those the table was found filled with.
   * - why: nothing is read before the write to tell what is lacking. An object is kept once however
   *   often it is placed, and the count only grows, so two that fill the same table leave it whole.
   */
  fill<F extends ValueMap>(table: Table<F>, placedObjects: Iterable<PlacedObject<F>>, blobCount: number): void {
    runInTransactionOn(this.#connection, sqlFilling(table, placedObjects, blobCount));
  }

  /** must: fill `table` with the first `blobCount` blobs before. */
  rowsInOrder(table: Table<ValueMap>, blobCount: number, by: readonly string[], stretch?: Stretch): Row[] {
    return this.#inOrder(table, blobCount, [...by, "_source"], stretch).map((row) => rowOf(table, row));
  }

  /** must: fill every table that `query` reads with the first `blobCount` blobs before. */
  rowsSelectedInOrder(query: Query<ValueMap>, blobCount: number, by: readonly string[], stretch?: Stretch): ValueMap[] {
    // why: rows that are equal in the fields asked for go by the others, so two that read the same come in one order.
    const others = fieldNamesOf(query).filter((fieldName) => !by.includes(fieldName));
    return this.#inOrder(query, blobCount, [...by, ...others], stretch).map((row) => dataOf(query, row));
  }

  /** must: fill every table that `rows` reads with the first `blobCount` blobs before. */
  rowCountOf(rows: Rows, blobCount: number): number {
    const [counted] = this.#run(sql`SELECT count(*) AS rowCount FROM (${sqlRowsOf(rows, blobCount)})`);
    return counted?.rowCount as number;
  }

  #inOrder(rows: Rows, blobCount: number, by: readonly string[], stretch?: Stretch): Record<string, SqliteValue>[] {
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
