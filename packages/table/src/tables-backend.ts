import { type Blob, DecodedObject, decodeBlob, type Link, type SchemaObject } from "@estoc/object";
import type { Blobs, FunctionTable, Rows } from "@estoc/query";
import type { Snapshot, SqliteStore } from "@estoc/store";
import {
  attachDerivedDatabase,
  readBytes,
  readLink,
  readNumber,
  runInTransactionOn,
  runOn,
  type Sql,
  type SqliteDatabase,
  type SqliteValue,
  sql,
} from "@estoc/store/sqlite";
import { type ClosedCollection, collectSchemas } from "./closed-collection.ts";
import { requireFieldsHeld } from "./collection-query.ts";
import type { FilledTable } from "./filled-tables.ts";
import { defineListOrderOn } from "./list-order.ts";
import { sqlRowsAndMissingBlobs } from "./missing-blobs.ts";
import { type NodeTable, type StatementReading, tableOf } from "./node-tables.ts";
import { defineObjectFunctionsOn } from "./object-functions.ts";
import { type RevisionRange, type RowsNarrowed, Statement } from "./statement.ts";

export interface RowsRead {
  readonly rows: readonly DecodedObject[];
  readonly schemas: readonly Blob[];
  readonly missingBlobs: readonly Blob[];
}

function checkBlobKept<B extends Blob>(blob: B, link: SqliteValue | undefined): B {
  if (blob.link !== link) throw new Error(`the row kept under ${readLink(link)} is another object`);
  return blob;
}

const readRowKept = ({ link, bytes }: Record<string, SqliteValue>): DecodedObject =>
  checkBlobKept(new DecodedObject(readBytes(bytes)), link);

const readBlobKept = ({ link, bytes }: Record<string, SqliteValue>): Blob =>
  checkBlobKept(decodeBlob(readBytes(bytes)), link);

const sqlNotingFilled = (definition: Link<unknown>, revision: number): Sql => sql`
  INSERT INTO tables.filled VALUES (${definition}, ${revision})
  ON CONFLICT (definition) DO UPDATE SET revision = max(revision, excluded.revision)`;

function* sqlStartingByWriting(statements: Iterable<Sql>): Iterable<Sql> {
  // why: a transaction that starts by writing waits for another connection that is writing to the file, and one
  // that starts by reading may be refused as it comes to write.
  yield sql`DELETE FROM tables.filled WHERE false`;
  yield* statements;
}

/**
 * why: a collection that still reads a group has no table of its own, as its rows are told beside the key of the
 * group, under a name that each statement gives.
 */
const nodeTableOf = (rows: Blobs): NodeTable | undefined =>
  rows.query.groupsRead.length === 0 ? tableOf(rows) : undefined;

export class TablesBackend {
  readonly #store: SqliteStore;
  readonly #functions: FunctionTable;

  constructor(store: SqliteStore, database: SqliteDatabase, functions: FunctionTable) {
    this.#store = store;
    this.#functions = functions;
    defineObjectFunctionsOn(store.connection);
    defineListOrderOn(store.connection);
    attachDerivedDatabase(store.connection, "tables", database, [
      sql`
        CREATE TABLE IF NOT EXISTS tables.filled (
          definition TEXT PRIMARY KEY,
          revision INTEGER NOT NULL
        ) WITHOUT ROWID`,
    ]);
  }

  async rowsOf(rows: Rows<SchemaObject>, snapshot: Snapshot): Promise<RowsRead> {
    requireFieldsHeld(rows);
    const blobsRead = await this.#read(rows, snapshot, (statement) =>
      this.#sqlReadingClosedCollection(statement, rows),
    );
    return {
      rows: blobsRead.filter(({ isRow }) => isRow === 1).map(readRowKept),
      schemas: collectSchemas(rows),
      missingBlobs: blobsRead.filter(({ isRow }) => isRow === 0).map(readBlobKept),
    };
  }

  async rowCountOf(rows: Blobs, snapshot: Snapshot): Promise<number> {
    const [countRow] = await this.#read(rows, snapshot, (statement) => [
      statement.sqlReading(sql`count(*) AS rowCount`),
    ]);
    return readNumber(countRow?.rowCount);
  }

  async #read(
    rows: Blobs,
    snapshot: Snapshot,
    sqlReadingBy: (statement: Statement) => Iterable<Sql>,
  ): Promise<Record<string, SqliteValue>[]> {
    const { revision } = snapshot;
    const statement = new Statement(this.#store, rows, { after: 0, upTo: revision }, this.#functions, () => undefined);
    for (const table of statement.tables) await this.#fill(table, snapshot);
    return this.#runInTransaction(this.#sqlReading(statement.rowsDependenciesFirst, rows, revision, sqlReadingBy));
  }

  /**
   * why: the revision is read apart from the write, as the blobs between are waited for, and another may fill
   * the table meanwhile. A row is kept once however often it is given, and the revision only grows, so two
   * that fill the same table leave it whole.
   */
  async #fill(table: FilledTable, snapshot: Snapshot): Promise<void> {
    const { revision } = snapshot;
    const filledRevision = this.#revisionFilledOf(table.definition);
    if (filledRevision !== undefined && filledRevision >= revision) return;
    const sqlKeepingEach: Sql[][] = [];
    for (const { link, firstRevision } of this.#blobsPutBetween(filledRevision ?? 0, revision))
      sqlKeepingEach.push(
        await table.sqlKeepingRowsOf({
          blob: await snapshot.readBlob(link),
          revision: firstRevision,
        }),
      );
    this.#runInTransaction([table.sqlMaking, ...sqlKeepingEach.flat(), sqlNotingFilled(table.definition, revision)]);
  }

  /** why: read in the transaction that updates the tables, so no other connection takes one past the revision between. */
  *#sqlReading(
    dependenciesFirst: readonly Blobs[],
    rows: Blobs,
    revision: number,
    sqlReadingBy: (statement: Statement) => Iterable<Sql>,
  ): Iterable<Sql> {
    for (const each of dependenciesFirst) yield* this.#sqlUpdatingTableOf(each, revision);
    yield* sqlReadingBy(this.#statementReadingTables(rows, { after: 0, upTo: revision }));
  }

  *#sqlReadingClosedCollection(statement: Statement, rows: Rows<SchemaObject>): Iterable<Sql> {
    const { closedCollection, sqlCreatingTables, sqlDroppingTables } = statement.putAsideClosedCollectionOf(rows);
    yield* sqlCreatingTables;
    yield sqlRowsAndMissingBlobs(closedCollection);
    // why: run here and not yielded, as `runInTransactionOn` gives back the rows of the last statement yielded to it.
    for (const sqlDropping of sqlDroppingTables) this.#run(sqlDropping);
  }

  *#sqlUpdatingTableOf(rows: Blobs, revision: number): Iterable<Sql> {
    const table = nodeTableOf(rows);
    if (table === undefined) return;
    const filledRevision = this.#revisionFilledOf(table.definition);
    if (filledRevision !== undefined && filledRevision >= revision) return;
    const statementReading: StatementReading = (rowsRead, after, rowsNarrowed) =>
      this.#statementReadingTables(rowsRead, { after, upTo: revision }, rowsNarrowed);
    yield* filledRevision === undefined
      ? table.sqlCreating(statementReading)
      : table.sqlUpdating(statementReading, filledRevision);
    yield sqlNotingFilled(table.definition, revision);
  }

  #statementReadingTables(rows: Blobs, revisions: RevisionRange, rowsNarrowed?: RowsNarrowed): Statement {
    const closedCollectionKeptOf = (each: Blobs) => this.#closedCollectionKeptOf(each, revisions);
    return new Statement(this.#store, rows, revisions, this.#functions, closedCollectionKeptOf, rowsNarrowed);
  }

  #closedCollectionKeptOf(rows: Blobs, revisions: RevisionRange): ClosedCollection | undefined {
    const table = nodeTableOf(rows);
    if (table === undefined) return undefined;
    const filledRevision = this.#revisionFilledOf(table.definition);
    return filledRevision === undefined ? undefined : table.closedCollectionIn(revisions, filledRevision, this.#store);
  }

  #revisionFilledOf(definition: Link<unknown>): number | undefined {
    const [revisionRow] = this.#run(sql`SELECT revision FROM tables.filled WHERE definition = ${definition}`);
    return revisionRow && readNumber(revisionRow.revision);
  }

  #blobsPutBetween(
    earlierRevision: number,
    revision: number,
  ): { readonly link: Link<unknown>; readonly firstRevision: number }[] {
    const blobs = this.#run(
      sql`SELECT link, revision FROM (${this.#store.blobsAtRevision(revision)}) WHERE revision > ${earlierRevision}`,
    );
    return blobs.map((blob) => ({
      link: readLink(blob.link),
      firstRevision: readNumber(blob.revision),
    }));
  }

  #runInTransaction(statements: Iterable<Sql>): Record<string, SqliteValue>[] {
    return runInTransactionOn(this.#store.connection, sqlStartingByWriting(statements));
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.#store.connection, statement);
  }
}
