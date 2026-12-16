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
import { type NodeTable, tableOf } from "./node-tables.ts";
import { dataOf, defineLinkFunctionOn } from "./row-link.ts";
import { type RevisionRange, Statement } from "./statement.ts";

export interface Row {
  readonly source: Link<unknown>;
  readonly data: ValueMap;
}

const rowOf = (rowSchema: SchemaObject, kept: Record<string, SqliteValue>): Row => ({
  source: kept[columnNameOf()] as Link<unknown>,
  data: dataOf(rowSchema, kept),
});

const sqlNotingFilled = (definition: Link<unknown>, revision: number): Sql => sql`
  INSERT INTO tables.filled VALUES (${definition}, ${revision})
  ON CONFLICT (definition) DO UPDATE SET revision = max(revision, excluded.revision)`;

function* sqlStartingByWriting(statements: Iterable<Sql>): Iterable<Sql> {
  // why: a transaction that starts by writing waits for another connection that is writing to the file, and one
  // that starts by reading may be refused as it comes to write.
  yield sql`DELETE FROM tables.filled WHERE false`;
  yield* statements;
}

/** why: rows that read a group are told beside its key under a name that the statement gives it, so no table holds them. */
const nodeTableOf = (rows: Blobs): NodeTable | undefined =>
  rows.query.groupsRead.length === 0 ? tableOf(rows) : undefined;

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
    const statement = new Statement(rows, { after: 0, upTo: revision }, this.#functions, () => undefined);
    for (const table of statement.tables) await this.#fill(table, revision);
    return this.#runInTransaction(this.#sqlReading(statement.rowsDependenciesFirst, rows, revision, columns));
  }

  /**
   * why: the revision is read apart from the write, as the blobs between are waited for, and another may fill
   * the table meanwhile. A row is kept once however often it is given, and the revision only grows, so two
   * that fill the same table leave it whole.
   */
  async #fill(table: FilledTable, revision: number): Promise<void> {
    const filledRevision = this.#revisionFilledOf(table.definition);
    if (filledRevision !== undefined && filledRevision >= revision) return;
    const sqlKeepingEach: Sql[][] = [];
    for (const blob of this.#blobsPutBetween(filledRevision ?? 0, revision))
      sqlKeepingEach.push(await table.sqlKeepingRowsOf(blob, this.#store));
    this.#runInTransaction([table.sqlMaking, ...sqlKeepingEach.flat(), sqlNotingFilled(table.definition, revision)]);
  }

  /** why: read in the transaction that updates the tables, so no other connection takes one past the revision between. */
  *#sqlReading(dependenciesFirst: readonly Blobs[], rows: Blobs, revision: number, columns: Sql): Iterable<Sql> {
    for (const each of dependenciesFirst) yield* this.#sqlUpdatingTableOf(each, revision);
    yield this.#statementReadingTables(rows, { after: 0, upTo: revision }).sqlReading(columns);
  }

  *#sqlUpdatingTableOf(rows: Blobs, revision: number): Iterable<Sql> {
    const table = nodeTableOf(rows);
    if (table === undefined) return;
    const filledRevision = this.#revisionFilledOf(table.definition);
    if (filledRevision !== undefined && filledRevision >= revision) return;
    const sqlRowsOfBlobsAfter = (after: number) =>
      this.#statementReadingTables(rows, { after, upTo: revision }).sqlReading(sql`*`);
    yield* table.sqlUpdating(sqlRowsOfBlobsAfter, filledRevision);
    yield sqlNotingFilled(table.definition, revision);
  }

  #statementReadingTables(rows: Blobs, revisions: RevisionRange): Statement {
    return new Statement(rows, revisions, this.#functions, (each) => this.#sqlKeptRowsOf(each, revisions));
  }

  #sqlKeptRowsOf(rows: Blobs, { after, upTo }: RevisionRange): Sql | undefined {
    // why: a table tells the rows of every blob, and not which of them are of the blobs put after a revision.
    if (after > 0) return undefined;
    const table = nodeTableOf(rows);
    if (table === undefined) return undefined;
    const filledRevision = this.#revisionFilledOf(table.definition);
    return filledRevision === undefined ? undefined : table.sqlRowsAt(upTo, filledRevision);
  }

  #revisionFilledOf(definition: Link<unknown>): number | undefined {
    const [filled] = this.#run(sql`SELECT revision FROM tables.filled WHERE definition = ${definition}`);
    return filled?.revision as number | undefined;
  }

  #blobsPutBetween(earlierRevision: number, revision: number): PutBlob[] {
    const blobs = this.#run(sql`SELECT * FROM (${blobsAtRevision(revision)}) WHERE revision > ${earlierRevision}`);
    return blobs.map((blob) => ({
      link: blob.link as Link<unknown>,
      revision: blob.revision as number,
    }));
  }

  #runInTransaction(statements: Iterable<Sql>): Record<string, SqliteValue>[] {
    return runInTransactionOn(this.#store.connection, sqlStartingByWriting(statements));
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.#store.connection, statement);
  }
}
