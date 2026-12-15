import type { Link, SchemaObject, ValueMap } from "@estoc/object";
import type { Blobs, FunctionTable, Rows } from "@estoc/query";
import { blobsAtRevision, type SqliteStore } from "@estoc/store";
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
import type { FilledTable, PutBlob } from "./filled-tables.ts";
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
  revision: number,
  sqlKeepingRows: Iterable<Sql>,
): Iterable<Sql> {
  // why: the revision goes first, so the transaction starts by writing and waits for another connection that
  // is writing to the file; one that starts by reading is refused as it comes to write.
  yield sql`
    INSERT INTO tables.filled VALUES (${definition}, ${revision})
    ON CONFLICT (definition) DO UPDATE SET revision = max(revision, excluded.revision)`;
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
          revision INTEGER NOT NULL
        ) WITHOUT ROWID`,
    ]);
  }

  async rowsOf(rows: Rows<ValueMap>, revision: number): Promise<Row[]> {
    const keptRows = await this.#read(rows, revision, sql`*`);
    return keptRows.map((row) => rowOf(rows.rowSchema, row));
  }

  async rowCountOf(rows: Blobs, revision: number): Promise<number> {
    const [counted] = await this.#read(rows, revision, sql`count(*) AS rowCount`);
    return counted?.rowCount as number;
  }

  async #read(rows: Blobs, revision: number, columns: Sql): Promise<Record<string, SqliteValue>[]> {
    const statement = new Statement(rows, revision, this.#functions);
    for (const table of statement.tables) await this.#fill(table, revision);
    return this.#run(statement.sqlReading(columns));
  }

  /**
   * why: the revision is read apart from the write, as the blobs between are waited for, and another may fill
   * the table meanwhile. A row is kept once however often it is given, and the revision only grows, so two
   * that fill the same table leave it whole.
   */
  async #fill(table: FilledTable, revision: number): Promise<void> {
    const filledRevision = this.#revisionFilledOf(table);
    if (filledRevision !== undefined && filledRevision >= revision) return;
    const sqlKeepingEach: Sql[][] = [];
    for (const blob of this.#blobsPutBetween(filledRevision ?? 0, revision))
      sqlKeepingEach.push(await table.sqlKeepingRowsOf(blob, this.#store));
    runInTransactionOn(this.#store.connection, sqlFilling(table, revision, sqlKeepingEach.flat()));
  }

  #revisionFilledOf({ definition }: FilledTable): number | undefined {
    const [filled] = this.#run(sql`SELECT revision FROM tables.filled WHERE definition = ${definition}`);
    return filled?.revision as number | undefined;
  }

  #blobsPutBetween(earlierRevision: number, revision: number): PutBlob[] {
    const blobs = this.#run(
      sql`SELECT * FROM (${blobsAtRevision(revision)}) WHERE revision > ${earlierRevision} ORDER BY place`,
    );
    return blobs.map((blob) => ({
      link: blob.link as Link<unknown>,
      place: blob.place as number,
      revision: blob.revision as number,
    }));
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.#store.connection, statement);
  }
}
