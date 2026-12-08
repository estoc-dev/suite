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
} from "@estoc/store/sqlite";
import type { Table } from "./table.ts";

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

const fieldNamesOf = ({ rowSchema }: Table<ValueMap>): string[] => Object.keys(rowSchema.document.fields);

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

function rowOf(table: Table<ValueMap>, kept: Record<string, SqliteValue>): Row {
  const source = decodeValue(kept._source as Uint8Array);
  if (!(source instanceof LinkValue)) throw new Error("the source of a row is a link");
  const members = fieldNamesOf(table).flatMap((fieldName) => {
    const value = kept[fieldName];
    return value instanceof Uint8Array ? [[fieldName, decodeValue(value)] as const] : [];
  });
  return { source: source.link, data: Object.fromEntries(members) };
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
    // why: a column is named with its table, as SQLite may take a name in quotes that no column has for a string.
    const order = joined([...by.map((fieldName) => sql`row.${quoted(fieldName)}`), sql`row._source`], ", ");
    const rows = this.#run(sql`
      SELECT * FROM ${nameOf(table)} row
      WHERE row._place <= ${blobCount}
      ORDER BY ${order}
      ${limitOf(stretch)}`);
    return rows.map((row) => rowOf(table, row));
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.#connection, statement);
  }
}
