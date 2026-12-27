import { type Blob, decodeBlob, ExtendedScope, type Link, Reference } from "@estoc/object";
import type { FunctionTable, Query } from "@estoc/query";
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
import { type ClosedSelection, collectSchemas } from "./closed-selection.ts";
import type { FilledTable } from "./filled-tables.ts";
import { defineListOrderOn } from "./list-order.ts";
import { sqlMembersAndMissingBlobs } from "./missing-blobs.ts";
import { type NodeTable, type StatementReading, tableOf } from "./node-tables.ts";
import { defineObjectFunctionsOn } from "./object-functions.ts";
import { type RowsNarrowed, Statement } from "./statement.ts";
import { StoreRevisions } from "./store-revisions.ts";

export interface MembersRead {
  readonly members: readonly Blob[];
  readonly blobsBesideSnapshot: readonly Blob[];
}

function readBlobKept({ link, bytes }: Record<string, SqliteValue>): Blob {
  const blob = decodeBlob(readBytes(bytes));
  if (blob.link !== link) throw new Error(`the row kept under ${readLink(link)} is another object`);
  return blob;
}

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
 * why: a query that still reads a group has no table of its own, as its rows are told beside the key of the
 * group, under a name that each statement gives.
 */
const nodeTableOf = (rows: Query): NodeTable | undefined =>
  rows.node.groupsRead.length === 0 ? tableOf(rows) : undefined;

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

  async membersOf(query: Query, snapshot: Snapshot): Promise<MembersRead> {
    await this.#fillTablesReadBy(query, snapshot);
    return this.#membersOfTablesFilled(query, snapshot);
  }

  async memberCountOf(query: Query, snapshot: Snapshot): Promise<number> {
    await this.#fillTablesReadBy(query, snapshot);
    const [countRow] = this.#read(query, snapshot.revision, (statement) => [
      statement.sqlReading(sql`count(*) AS memberCount`),
    ]);
    return readNumber(countRow?.memberCount);
  }

  /**
   * why: a function is run outside of a statement, so what it gives of members that the store does not hold is
   * kept before the statement that reads it, of the members read at the same snapshot.
   */
  async #fillTablesReadBy(rows: Query, snapshot: Snapshot): Promise<void> {
    const statement = this.#statementReadingNoTable(rows, snapshot.revision);
    for (const table of statement.tables) await this.#fill(table, snapshot);
    for (const { table, query } of statement.tablesFilledOfMembers) {
      const { members } = await this.#membersOfTablesFilled(query, snapshot);
      const sqlKeepingEach: Sql[][] = [];
      // why: run on each member at every read, as the table tells what was given of a member, and not whether
      // the function was run on one that it gave nothing of.
      for (const member of members) sqlKeepingEach.push(await table.sqlKeepingMembersGivenOf(member));
      this.#runInTransaction([table.sqlMaking, ...sqlKeepingEach.flat()]);
    }
  }

  /** must: fill the tables that `query` reads before this. */
  async #membersOfTablesFilled(query: Query, snapshot: Snapshot): Promise<MembersRead> {
    const blobsRead = this.#read(query, snapshot.revision, (statement) =>
      this.#sqlReadingClosedSelection(statement, query),
    );
    const links = blobsRead.filter(({ isMember }) => isMember === 1).map(({ link }) => readLink(link));
    const blobsBesideSnapshot = blobsRead.filter(({ isMember }) => isMember === 0).map(readBlobKept);
    const schemas = collectSchemas(query, this.#revisionsUpTo(snapshot.revision));
    const scope = new ExtendedScope(snapshot, [...schemas, ...blobsBesideSnapshot]);
    const members: Blob[] = [];
    // why: a query that reads a group tells a member once beside the key of each group that gives it.
    for (const link of new Set(links)) members.push(await new Reference(link, scope).read());
    return { members, blobsBesideSnapshot };
  }

  #read(
    rows: Query,
    revision: number,
    sqlReadingBy: (statement: Statement) => Iterable<Sql>,
  ): Record<string, SqliteValue>[] {
    const { rowsDependenciesFirst } = this.#statementReadingNoTable(rows, revision);
    return this.#runInTransaction(this.#sqlReading(rowsDependenciesFirst, rows, revision, sqlReadingBy));
  }

  #statementReadingNoTable(rows: Query, revision: number): Statement {
    return new Statement(rows, this.#revisionsUpTo(revision), this.#functions, () => undefined);
  }

  #revisionsUpTo(revision: number): StoreRevisions {
    return new StoreRevisions(this.#store, { after: 0, upTo: revision });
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
    dependenciesFirst: readonly Query[],
    rows: Query,
    revision: number,
    sqlReadingBy: (statement: Statement) => Iterable<Sql>,
  ): Iterable<Sql> {
    for (const each of dependenciesFirst) yield* this.#sqlUpdatingTableOf(each, revision);
    yield* sqlReadingBy(this.#statementReadingTables(rows, this.#revisionsUpTo(revision)));
  }

  *#sqlReadingClosedSelection(statement: Statement, query: Query): Iterable<Sql> {
    const { closedSelection, sqlCreatingTables, sqlDroppingTables } = statement.putAsideClosedSelectionOf(query);
    yield* sqlCreatingTables;
    yield sqlMembersAndMissingBlobs(closedSelection);
    // why: run here and not yielded, as `runInTransactionOn` gives back the rows of the last statement yielded to it.
    for (const sqlDropping of sqlDroppingTables) this.#run(sqlDropping);
  }

  *#sqlUpdatingTableOf(rows: Query, revision: number): Iterable<Sql> {
    const table = nodeTableOf(rows);
    if (table === undefined) return;
    const filledRevision = this.#revisionFilledOf(table.definition);
    if (filledRevision !== undefined && filledRevision >= revision) return;
    const statementReading: StatementReading = (rowsRead, after, rowsNarrowed) =>
      this.#statementReadingTables(rowsRead, new StoreRevisions(this.#store, { after, upTo: revision }), rowsNarrowed);
    yield* filledRevision === undefined
      ? table.sqlCreating(statementReading)
      : table.sqlUpdating(statementReading, filledRevision);
    yield sqlNotingFilled(table.definition, revision);
  }

  #statementReadingTables(rows: Query, revisions: StoreRevisions, rowsNarrowed?: RowsNarrowed): Statement {
    const closedSelectionKeptOf = (each: Query) => this.#closedSelectionKeptOf(each, revisions);
    return new Statement(rows, revisions, this.#functions, closedSelectionKeptOf, rowsNarrowed);
  }

  #closedSelectionKeptOf(rows: Query, revisions: StoreRevisions): ClosedSelection | undefined {
    const table = nodeTableOf(rows);
    if (table === undefined) return undefined;
    const filledRevision = this.#revisionFilledOf(table.definition);
    return filledRevision === undefined ? undefined : table.closedSelectionIn(revisions, filledRevision);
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
