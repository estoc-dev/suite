import type { Closed, Collection } from "@estoc/collection";
import { type Blob, decodeBlob, type Link, readBlob, type Scope } from "@estoc/object";
import { type FunctionTable, isInputFitting, type Query, roots } from "@estoc/query";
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
import { ClosedInput } from "./closed-input.ts";
import { type ClosedSelection, collectSchemas } from "./closed-selection.ts";
import type { FilledTable } from "./filled-tables.ts";
import { defineListOrderOn } from "./list-order.ts";
import { sqlMembersAndMissingBlobs } from "./missing-blobs.ts";
import { type NodeTable, type StatementReading, tableOf } from "./node-tables.ts";
import { defineObjectFunctionsOn } from "./object-functions.ts";
import { type RowsNarrowed, Statement } from "./statement.ts";
import type { StatementInput } from "./statement-input.ts";
import { StoreRevisions } from "./store-revisions.ts";

export interface MembersRead {
  readonly members: readonly Blob[];
  readonly blobsBesideInput: readonly Blob[];
}

export interface QueryReads {
  readMembers(): Promise<MembersRead>;
  readMemberCount(): Promise<number>;
}

interface InputSource {
  readonly input: StatementInput;
  readonly scope: Scope;
  sqlReading(rows: Query, sqlReadingBy: (statement: Statement) => Iterable<Sql>): Iterable<Sql>;
  keepMembersGiven(table: FilledTable, sqlKeepingMembers: readonly Sql[]): void;
}

function readBlobKept({ link, bytes }: Record<string, SqliteValue>): Blob {
  const blob = decodeBlob(readBytes(bytes));
  if (blob.link !== link) throw new Error(`the row kept under ${readLink(link)} is another object`);
  return blob;
}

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
          collection TEXT NOT NULL
        ) WITHOUT ROWID`,
    ]);
  }

  readsOf(input: Closed<Collection<Blob>>, query: Query): QueryReads {
    return {
      readMembers: async () => {
        const source = await this.#sourceOf(input, query);
        await this.#keepMembersGivenReadBy(query, source);
        return this.#membersOf(query, source);
      },
      readMemberCount: async () => {
        const source = await this.#sourceOf(input, query);
        await this.#keepMembersGivenReadBy(query, source);
        const [countRow] = this.#read(query, source, (statement) => [
          statement.sqlReading(sql`count(*) AS memberCount`),
        ]);
        return readNumber(countRow?.memberCount);
      },
    };
  }

  async #sourceOf(input: Closed<Collection<Blob>>, query: Query): Promise<InputSource> {
    // why: the store tells its roots by their links alone, so an input read as rows is written to a table of its
    // own, with the fields of each.
    if (!isInputFitting(query, roots)) return this.#sourceReadFrom(input, query);
    const name = await input.readName();
    const snapshot = await this.#store.snapshotNamed(name);
    return snapshot === undefined
      ? this.#sourceReadFrom(input, query)
      : this.#sourceAt(snapshot, this.#revisionNamed(name), query);
  }

  async #sourceAt(snapshot: Snapshot, revision: number, query: Query): Promise<InputSource> {
    const input = new StoreRevisions(this.#store, { after: 0, upTo: revision });
    for (const table of this.#statementReadingNoTable(query, input).tables) await this.#fill(table, snapshot, revision);
    return {
      input,
      scope: snapshot.scope,
      sqlReading: (rows, sqlReadingBy) => this.#sqlReadingTables(rows, input, sqlReadingBy),
      keepMembersGiven: (table, sqlKeepingMembers) => {
        this.#runInTransaction([table.sqlMaking, ...sqlKeepingMembers]);
      },
    };
  }

  async #sourceReadFrom(closed: Closed<Collection<Blob>>, query: Query): Promise<InputSource> {
    const input = await ClosedInput.readFrom(closed, query);
    return {
      input,
      scope: input.scope,
      sqlReading: (rows, sqlReadingBy) => this.#sqlReadingClosed(rows, input, sqlReadingBy),
      keepMembersGiven: (table, sqlKeepingMembers) => input.keepMembersGiven(table, sqlKeepingMembers),
    };
  }

  /**
   * why: a function is run outside of a statement, so what it gives of members that the tables are not filled of is
   * kept before the statement that reads it, of the members read of the same input.
   */
  async #keepMembersGivenReadBy(rows: Query, source: InputSource): Promise<void> {
    for (const { table, query } of this.#statementReadingNoTable(rows, source.input).tablesFilledOfMembers) {
      const { members } = await this.#membersOf(query, source);
      const sqlKeepingEach: Sql[][] = [];
      // why: run on each member at every read, as the table tells what was given of a member, and not whether
      // the function was run on one that it gave nothing of.
      for (const member of members) sqlKeepingEach.push(await table.sqlKeepingRowsOf(member));
      source.keepMembersGiven(table, sqlKeepingEach.flat());
    }
  }

  /** must: keep the members given that `query` reads before this. */
  async #membersOf(query: Query, source: InputSource): Promise<MembersRead> {
    const blobsRead = this.#read(query, source, (statement) => this.#sqlReadingClosedSelection(statement, query));
    const links = blobsRead.filter(({ isMember }) => isMember === 1).map(({ link }) => readLink(link));
    const blobsBesideInput = blobsRead.filter(({ isMember }) => isMember === 0).map(readBlobKept);
    const schemas = collectSchemas(query);
    const scope = await source.scope.readExtended([...schemas, ...blobsBesideInput]);
    const members: Blob[] = [];
    // why: a query that reads a group tells a member once beside the key of each group that gives it.
    for (const link of new Set(links)) members.push(await readBlob(link, scope));
    return { members, blobsBesideInput };
  }

  #read(
    rows: Query,
    source: InputSource,
    sqlReadingBy: (statement: Statement) => Iterable<Sql>,
  ): Record<string, SqliteValue>[] {
    return this.#runInTransaction(source.sqlReading(rows, sqlReadingBy));
  }

  #statementReadingNoTable(rows: Query, input: StatementInput): Statement {
    return new Statement(rows, input, this.#functions, () => undefined);
  }

  /**
   * why: the revision is read apart from the write, as the blobs between are waited for, and another may fill
   * the table meanwhile. A row is kept once however often it is given and none is deleted, so the table has the
   * rows of each collection it was filled of, whichever is noted last.
   */
  async #fill(table: FilledTable, snapshot: Snapshot, revision: number): Promise<void> {
    const filledRevision = this.#revisionFilledOf(table.definition);
    if (filledRevision !== undefined && filledRevision >= revision) return;
    const sqlKeepingEach: Sql[][] = [];
    for (const link of this.#linksPutBetween(filledRevision ?? 0, revision))
      sqlKeepingEach.push(await table.sqlKeepingRowsOf(await snapshot.readBlob(link)));
    this.#runInTransaction([table.sqlMaking, ...sqlKeepingEach.flat(), this.#sqlNotingFilled(table, revision)]);
  }

  /**
   * why: read in the transaction that updates the tables, before another connection can fill one of another
   * collection.
   */
  *#sqlReadingTables(
    rows: Query,
    revisions: StoreRevisions,
    sqlReadingBy: (statement: Statement) => Iterable<Sql>,
  ): Iterable<Sql> {
    const { rowsDependenciesFirst } = this.#statementReadingNoTable(rows, revisions);
    for (const each of rowsDependenciesFirst) yield* this.#sqlUpdatingTableOf(each, revisions.upTo);
    yield* sqlReadingBy(this.#statementReadingTables(rows, revisions));
  }

  *#sqlReadingClosed(
    rows: Query,
    input: ClosedInput,
    sqlReadingBy: (statement: Statement) => Iterable<Sql>,
  ): Iterable<Sql> {
    yield* input.sqlCreatingTables();
    yield* sqlReadingBy(this.#statementReadingNoTable(rows, input));
    this.#runAfterRead(input.sqlDroppingTables);
  }

  *#sqlReadingClosedSelection(statement: Statement, query: Query): Iterable<Sql> {
    const { closedSelection, sqlCreatingTables, sqlDroppingTables } = statement.putAsideClosedSelectionOf(query);
    yield* sqlCreatingTables;
    yield sqlMembersAndMissingBlobs(closedSelection);
    this.#runAfterRead(sqlDroppingTables);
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
    yield this.#sqlNotingFilled(table, revision);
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

  #sqlNotingFilled({ definition }: FilledTable | NodeTable, revision: number): Sql {
    return sql`
      INSERT OR REPLACE INTO tables.filled (definition, collection)
      SELECT ${definition}, name FROM (${this.#store.collections}) WHERE revision = ${revision}`;
  }

  #revisionFilledOf(definition: Link<unknown>): number | undefined {
    const [revisionRow] = this.#run(sql`
      SELECT revision FROM (${this.#store.collections})
      WHERE name = (SELECT collection FROM tables.filled WHERE definition = ${definition})`);
    return revisionRow && readNumber(revisionRow.revision);
  }

  #revisionNamed(name: Link<unknown>): number {
    const [collectionRow] = this.#run(sql`SELECT revision FROM (${this.#store.collections}) WHERE name = ${name}`);
    return readNumber(collectionRow?.revision);
  }

  #linksPutBetween(earlierRevision: number, revision: number): Link<unknown>[] {
    const blobs = this.#run(
      sql`SELECT link FROM (${this.#store.blobsAtRevision(revision)}) WHERE revision > ${earlierRevision}`,
    );
    return blobs.map(({ link }) => readLink(link));
  }

  /** why: run and not yielded, as `runInTransactionOn` gives back the rows of the last statement yielded to it. */
  #runAfterRead(statements: Iterable<Sql>): void {
    for (const statement of statements) this.#run(statement);
  }

  #runInTransaction(statements: Iterable<Sql>): Record<string, SqliteValue>[] {
    return runInTransactionOn(this.#store.connection, sqlStartingByWriting(statements));
  }

  #run(statement: Sql): Record<string, SqliteValue>[] {
    return runOn(this.#store.connection, statement);
  }
}
