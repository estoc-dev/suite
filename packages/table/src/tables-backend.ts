import { type Blob, decodeBlob, ExtendedScope, type Link, Reference } from "@estoc/object";
import type { Blobs, FunctionTable } from "@estoc/query";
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
import { requireReadOfTables } from "./collection-query.ts";
import type { FilledTable } from "./filled-tables.ts";
import { defineListOrderOn } from "./list-order.ts";
import { sqlMembersAndMissingBlobs } from "./missing-blobs.ts";
import { type NodeTable, type StatementReading, tableOf } from "./node-tables.ts";
import { defineObjectFunctionsOn } from "./object-functions.ts";
import { type RevisionRange, type RowsNarrowed, Statement } from "./statement.ts";

export interface MembersRead {
  readonly links: readonly Link<unknown>[];
  readonly schemas: readonly Blob[];
  readonly blobsBesideSnapshot: readonly Blob[];
}

/** why: a member is read by its link, so one that the snapshot holds is read of it, and its closure with it. */
export async function readMembers(
  { links, schemas, blobsBesideSnapshot }: MembersRead,
  snapshot: Snapshot,
): Promise<Blob[]> {
  const scope = new ExtendedScope(snapshot, [...schemas, ...blobsBesideSnapshot]);
  const members: Blob[] = [];
  for (const link of links) members.push(await new Reference(link, scope).read());
  return members;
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

  async membersOf(collection: Blobs, snapshot: Snapshot): Promise<MembersRead> {
    requireReadOfTables(collection);
    await this.#fillTablesReadBy(collection, snapshot);
    return this.#membersOfTablesFilled(collection, snapshot.revision);
  }

  async rowCountOf(rows: Blobs, snapshot: Snapshot): Promise<number> {
    requireReadOfTables(rows);
    await this.#fillTablesReadBy(rows, snapshot);
    const [countRow] = this.#read(rows, snapshot.revision, (statement) => [
      statement.sqlReading(sql`count(*) AS rowCount`),
    ]);
    return readNumber(countRow?.rowCount);
  }

  /**
   * why: a function is run outside of a statement, so what it gives of members that the store does not hold is
   * kept before the statement that reads it, of the members read at the same snapshot.
   */
  async #fillTablesReadBy(rows: Blobs, snapshot: Snapshot): Promise<void> {
    const statement = this.#statementReadingNoTable(rows, snapshot.revision);
    for (const table of statement.tables) await this.#fill(table, snapshot);
    for (const { table, collection } of statement.tablesFilledOfMembers) {
      const sqlKeepingEach: Sql[][] = [];
      // why: run on each member at every read, as the table tells what was given of a member, and not whether
      // the function was run on one that it gave nothing of.
      for (const member of await readMembers(this.#membersOfTablesFilled(collection, snapshot.revision), snapshot))
        sqlKeepingEach.push(await table.sqlKeepingMembersGivenOf(member));
      this.#runInTransaction([table.sqlMaking, ...sqlKeepingEach.flat()]);
    }
  }

  /** must: fill the tables that `collection` reads before this. */
  #membersOfTablesFilled(collection: Blobs, revision: number): MembersRead {
    const blobsRead = this.#read(collection, revision, (statement) =>
      this.#sqlReadingClosedCollection(statement, collection),
    );
    const links = blobsRead.filter(({ isMember }) => isMember === 1).map(({ link }) => readLink(link));
    return {
      // why: a collection that reads a group tells a member once beside the key of each group that gives it.
      links: [...new Set(links)],
      schemas: collectSchemas(collection),
      blobsBesideSnapshot: blobsRead.filter(({ isMember }) => isMember === 0).map(readBlobKept),
    };
  }

  #read(
    rows: Blobs,
    revision: number,
    sqlReadingBy: (statement: Statement) => Iterable<Sql>,
  ): Record<string, SqliteValue>[] {
    const { rowsDependenciesFirst } = this.#statementReadingNoTable(rows, revision);
    return this.#runInTransaction(this.#sqlReading(rowsDependenciesFirst, rows, revision, sqlReadingBy));
  }

  #statementReadingNoTable(rows: Blobs, revision: number): Statement {
    return new Statement(this.#store, rows, { after: 0, upTo: revision }, this.#functions, () => undefined);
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

  *#sqlReadingClosedCollection(statement: Statement, collection: Blobs): Iterable<Sql> {
    const { closedCollection, sqlCreatingTables, sqlDroppingTables } = statement.putAsideClosedCollectionOf(collection);
    yield* sqlCreatingTables;
    yield sqlMembersAndMissingBlobs(closedCollection);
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
