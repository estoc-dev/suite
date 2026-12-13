import type { Link, SchemaObject, ValueMap } from "@estoc/object";
import { type FunctionTable, type RowsExpression, rowSchemaOf } from "@estoc/query";
import { firstBlobs, type SqliteStore } from "@estoc/store";
import {
  attachDerivedDatabase,
  runInTransactionOn,
  runOn,
  type Sql,
  type SqliteDatabase,
  type SqliteValue,
  sql,
} from "@estoc/store/sqlite";
import { columnNameOf } from "./columns.ts";
import type { FilledTable } from "./filled-tables.ts";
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

function* sqlFilling(
  { definition, sqlMaking }: FilledTable,
  blobCount: number,
  sqlKeepingRows: Iterable<Sql>,
): Iterable<Sql> {
  // why: the count goes first, so the transaction starts by writing and waits for another connection that
  // is writing to the file; one that starts by reading is refused as it comes to write.
  yield sql`
    INSERT INTO tables.filled VALUES (${definition}, ${blobCount})
    ON CONFLICT (definition) DO UPDATE SET blobCount = max(blobCount, excluded.blobCount)`;
  yield sqlMaking;
  yield* sqlKeepingRows;
}

export class TablesBackend {
  readonly #store: SqliteStore;
  readonly #functions: FunctionTable;

  constructor(store: SqliteStore, functions: FunctionTable, database?: SqliteDatabase) {
    this.#store = store;
    this.#functions = functions;
    defineLinkFunctionOn(store.connection);
    attachDerivedDatabase(store.connection, "tables", database, [
      sql`
        CREATE TABLE IF NOT EXISTS tables.filled (
          definition TEXT PRIMARY KEY,
          blobCount INTEGER NOT NULL
        ) WITHOUT ROWID`,
    ]);
  }

  async rowsOf(rows: RowsExpression, blobCount: number): Promise<Row[]> {
    const keptRows = await this.#read(rows, blobCount, sql`*`);
    return keptRows.map((row) => rowOf(rowSchemaOf(rows.members), row));
  }

  async rowCountOf(rows: RowsExpression, blobCount: number): Promise<number> {
    const [counted] = await this.#read(rows, blobCount, sql`count(*) AS rowCount`);
    return counted?.rowCount as number;
  }

  async #read(rows: RowsExpression, blobCount: number, columns: Sql): Promise<Record<string, SqliteValue>[]> {
    const statement = new Statement(rows, blobCount, this.#functions);
    for (const table of statement.tables) await this.#fill(table, blobCount);
    return this.#run(statement.sqlReading(columns));
  }

  /**
   * why: the count is read apart from the write, as the blobs between are waited for, and another may fill
   * the table meanwhile. A row is kept once however often it is given, and the count only grows, so two
   * that fill the same table leave it whole.
   */
  async #fill(table: FilledTable, blobCount: number): Promise<void> {
    const filledBlobCount = this.#blobCountFilledOf(table);
    if (filledBlobCount !== undefined && filledBlobCount >= blobCount) return;
    const skippedBlobCount = filledBlobCount ?? 0;
    const sqlKeepingEach: Sql[][] = [];
    for (const [at, blob] of this.#linksAmongFirst(blobCount, skippedBlobCount).entries())
      sqlKeepingEach.push(await table.sqlKeepingRowsOf(blob, skippedBlobCount + at + 1, this.#store));
    runInTransactionOn(this.#store.connection, sqlFilling(table, blobCount, sqlKeepingEach.flat()));
  }

  #blobCountFilledOf({ definition }: FilledTable): number | undefined {
    const [filled] = this.#run(sql`SELECT blobCount FROM tables.filled WHERE definition = ${definition}`);
    return filled?.blobCount as number | undefined;
  }

  #linksAmongFirst(blobCount: number, skippedBlobCount: number): Link<unknown>[] {
    const blobs = this.#run(
      sql`SELECT link FROM (${firstBlobs(blobCount)}) ORDER BY place LIMIT -1 OFFSET ${skippedBlobCount}`,
    );
    return blobs.map(({ link }) => link as Link<unknown>);
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.#store.connection, statement);
  }
}
