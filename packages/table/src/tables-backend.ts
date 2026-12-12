import type { Link, SchemaObject, ValueMap } from "@estoc/object";
import { type FunctionName, type PlacedBlobData, placedBlobSchema, type RowsExpression } from "@estoc/query";
import { firstBlobs } from "@estoc/store";
import {
  attachDerivedDatabase,
  runInTransactionOn,
  runOn,
  type Sql,
  type SqliteConnection,
  type SqliteDatabase,
  type SqliteValue,
  sql,
} from "@estoc/store/sqlite";
import { columnNameOf } from "./columns.ts";
import {
  definitionOfFunction,
  definitionOfSchema,
  type GivenRow,
  linksOfBlobsDefinition,
  type PlacedObject,
  placedBlobsDefinition,
  placedBlobsTable,
  sqlFilling,
  sqlGivingEach,
  sqlKeepingLinks,
  sqlPlacingEach,
  tableOfSchema,
} from "./filled-tables.ts";
import { dataOf, defineLinkFunctionOn } from "./row-link.ts";
import { Statement } from "./statement.ts";

export interface Row {
  readonly source: Link<unknown>;
  readonly data: ValueMap;
}

const rowOf = (rowSchema: SchemaObject, kept: Record<string, SqliteValue>): Row => ({
  source: kept[columnNameOf()] as Link<unknown>,
  data: dataOf(rowSchema, kept),
});

export class TablesBackend {
  readonly #connection: SqliteConnection;

  /** must: `connection` is that of the blobs whose objects the tables hold. */
  constructor(connection: SqliteConnection, database?: SqliteDatabase) {
    this.#connection = connection;
    defineLinkFunctionOn(connection);
    attachDerivedDatabase(connection, "tables", database, [
      sql`
        CREATE TABLE IF NOT EXISTS tables.filled (
          definition TEXT PRIMARY KEY,
          blobCount INTEGER NOT NULL
        ) WITHOUT ROWID`,
    ]);
  }

  blobCountFilledOf(rowSchema: SchemaObject): number | undefined {
    return this.#blobCountFilledUnder(definitionOfSchema(rowSchema));
  }

  blobCountFilledOfFunction(name: FunctionName, rowSchema: SchemaObject): number | undefined {
    return this.#blobCountFilledUnder(definitionOfFunction(name, rowSchema));
  }

  blobCountFilledOfLinks(): number | undefined {
    return this.#blobCountFilledUnder(linksOfBlobsDefinition);
  }

  blobCountFilledOfPlacedBlobs(): number | undefined {
    return this.#blobCountFilledUnder(placedBlobsDefinition);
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
  fill<F extends ValueMap>(
    rowSchema: SchemaObject<F>,
    placedObjects: Iterable<PlacedObject<F>>,
    blobCount: number,
  ): void {
    const placed = sqlPlacingEach(tableOfSchema(rowSchema), rowSchema, placedObjects);
    runInTransactionOn(this.#connection, sqlFilling(definitionOfSchema(rowSchema), blobCount, placed));
  }

  /**
   * must: `placedBlobs` holds the row of every blob among the first `blobCount` that is placed after those
   * the table was found filled with.
   */
  fillPlacedBlobs(placedBlobs: Iterable<PlacedObject<PlacedBlobData>>, blobCount: number): void {
    const placed = sqlPlacingEach(placedBlobsTable, placedBlobSchema, placedBlobs);
    runInTransactionOn(this.#connection, sqlFilling(placedBlobsDefinition, blobCount, placed));
  }

  /**
   * must: `givenRows` holds every row that the function of `name` gives of each blob among the first
   * `blobCount` that is placed after those its table was found filled with.
   */
  fillOfFunction<F extends ValueMap>(
    name: FunctionName,
    rowSchema: SchemaObject<F>,
    givenRows: Iterable<GivenRow<F>>,
    blobCount: number,
  ): void {
    const given = sqlGivingEach(name, rowSchema, givenRows);
    runInTransactionOn(this.#connection, sqlFilling(definitionOfFunction(name, rowSchema), blobCount, given));
  }

  /**
   * must: `linksByBlob` holds, for every blob among the first `blobCount` that is placed after those
   * the links were found filled with, the links it holds.
   */
  fillLinks(linksByBlob: ReadonlyMap<Link<unknown>, Iterable<Link<unknown>>>, blobCount: number): void {
    const kept = sqlKeepingLinks(linksByBlob);
    runInTransactionOn(this.#connection, sqlFilling(linksOfBlobsDefinition, blobCount, kept));
  }

  /** must: fill every table that `rows` read with the first `blobCount` blobs before. */
  rowsOf(rows: RowsExpression, blobCount: number): Row[] {
    return this.#run(Statement.sqlReading(rows, blobCount, sql`*`)).map((row) => rowOf(rows.rowSchema, row));
  }

  /** must: fill every table that `rows` read with the first `blobCount` blobs before. */
  rowCountOf(rows: RowsExpression, blobCount: number): number {
    const [counted] = this.#run(Statement.sqlReading(rows, blobCount, sql`count(*) AS rowCount`));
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
