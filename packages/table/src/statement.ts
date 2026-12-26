import type { Link } from "@estoc/object";
import type { Blobs, FunctionTable, Grouping } from "@estoc/query";
import type { SqliteStore } from "@estoc/store";
import { joined, quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { sqlCommittedBlobs, sqlHeldBlobs, sqlInput } from "./blob-rows.ts";
import { ClosedCollection } from "./closed-collection.ts";
import { sqlClosureOf } from "./closures.ts";
import type { FilledTable, MembersGivenTable } from "./filled-tables.ts";
import { followLinks, isHeld } from "./followed-links.ts";
import { sqlRowsOfGroup, sqlRowsPutTogether } from "./groups.ts";
import { sqlRowsJoined, sqlRowsJoinedBySame, sqlRowsReached } from "./joins.ts";
import { collectionKeptByStore } from "./kept-by-store.ts";
import { sqlRowsKept } from "./kept-rows.ts";
import { refusalOfBinding } from "./members-given.ts";
import { sqlBlobsOf, sqlLinked } from "./object-functions.ts";
import { sqlRowsOrdered } from "./ordering.ts";
import { sqlLinkRows, sqlMembersOf, sqlRowsOfFunction } from "./rows-of-collection.ts";
import { sqlMembersLinkedAt, sqlRowsTaken } from "./taken-fields.ts";
import { sqlRowsUnnested } from "./unnesting.ts";

export interface RevisionRange {
  readonly after: number;
  readonly upTo: number;
}

export interface ClosedCollectionPutAside<C extends Blobs> {
  readonly closedCollection: ClosedCollection<C>;
  readonly sqlCreatingTables: readonly Sql[];
  readonly sqlDroppingTables: readonly Sql[];
}

export interface RowsNarrowed {
  readonly rows: Blobs;
  readonly condition: Sql;
}

export interface TableFilledOfMembers {
  readonly table: MembersGivenTable;
  readonly collection: Blobs;
}

interface NamedRows {
  readonly rows: Blobs;
  readonly name: Sql;
  readonly definition: Sql;
  readonly closedCollectionKept: ClosedCollection | undefined;
}

export class Statement {
  readonly store: SqliteStore;
  readonly revisions: RevisionRange;
  readonly functions: FunctionTable;
  readonly #closedCollectionKeptOf: (rows: Blobs) => ClosedCollection | undefined;
  readonly #rowsNarrowed: RowsNarrowed | undefined;
  readonly #rows: Blobs;
  readonly #tables = new Map<Link<unknown>, FilledTable>();
  readonly #tablesFilledOfMembers = new Map<string, TableFilledOfMembers>();
  readonly #namedRows = new Map<Link<unknown>, NamedRows>();
  readonly #keyColumns = new Map<Link<unknown>, Sql>();

  constructor(
    store: SqliteStore,
    rows: Blobs,
    revisions: RevisionRange,
    functions: FunctionTable,
    closedCollectionKeptOf: (rows: Blobs) => ClosedCollection | undefined,
    rowsNarrowed?: RowsNarrowed,
  ) {
    this.store = store;
    this.revisions = revisions;
    this.functions = functions;
    this.#closedCollectionKeptOf = closedCollectionKeptOf;
    this.#rowsNarrowed = rowsNarrowed;
    this.#rows = rows;
    this.nameRows(rows);
  }

  get tables(): Iterable<FilledTable> {
    return this.#tables.values();
  }

  /** why: in the order they were named, so a table comes after those that the rows of its collection read. */
  get tablesFilledOfMembers(): Iterable<TableFilledOfMembers> {
    return this.#tablesFilledOfMembers.values();
  }

  get rowsDependenciesFirst(): Blobs[] {
    return [...this.#namedRows.values()].map(({ rows }) => rows);
  }

  sqlReading(columns: Sql, rows: Blobs = this.#rows): Sql {
    const nameOfRows = this.nameRows(rows);
    return sql`WITH ${this.#sqlDefiningRows()} SELECT ${columns} FROM ${nameOfRows}`;
  }

  /**
   * why: rows that no table keeps are put in one of their own and not named in the statement that reads them all,
   * since SQLite copies what is named into each place that reads it, and refuses too many copies.
   */
  putAsideClosedCollectionOf<C extends Blobs>(
    rows: C,
    sqlRows: Sql = this.sqlReading(sql`*`, rows),
  ): ClosedCollectionPutAside<C> {
    const tables: { readonly name: Sql; readonly sqlRows: Sql }[] = [];
    const putAside = (sqlRowsRead: Sql): Sql => {
      const name = sql`temp.${quoted(`_closedCollection${tables.length}`)}`;
      tables.push({ name, sqlRows: sqlRowsRead });
      return sql`SELECT * FROM ${name}`;
    };
    const sqlRowsPutAside = (collection: Blobs): Sql => putAside(this.sqlReading(sql`*`, collection));
    return {
      closedCollection: this.#closedCollectionOf(rows, putAside(sqlRows), sqlRowsPutAside),
      sqlCreatingTables: tables.map(({ name, sqlRows }) => sql`CREATE TABLE ${name} AS ${sqlRows}`),
      sqlDroppingTables: tables.map(({ name }) => sql`DROP TABLE ${name}`),
    };
  }

  nameTable(table: FilledTable): Sql {
    this.#tables.set(table.definition, table);
    return table.name;
  }

  /**
   * why: a table is filled of each blob that the store holds. A collection may have members that the store does
   * not hold, and what is given of those is kept as the collection is read.
   */
  nameTableGivenOf(table: MembersGivenTable, collection: Blobs): Sql {
    if (isHeld(collection)) return this.nameTable(table);
    // why: the rows of the collection are named first, so the tables that they read come before this one.
    this.nameRows(collection);
    const key = JSON.stringify([table.definition, collection.query.object.link]);
    this.#tablesFilledOfMembers.set(key, { table, collection });
    return table.name;
  }

  nameRows(rows: Blobs): Sql {
    return this.#namedRowsOf(rows).name;
  }

  closedCollectionOf(rows: Blobs): ClosedCollection {
    const sqlRowsNamed = (collection: Blobs): Sql => sql`SELECT * FROM ${this.nameRows(collection)}`;
    return this.#closedCollectionOf(rows, sqlRowsNamed(rows), sqlRowsNamed);
  }

  #namedRowsOf(rows: Blobs): NamedRows {
    const { link } = rows.query.object;
    const existingRows = this.#namedRows.get(link);
    if (existingRows !== undefined) return existingRows;
    const closedCollectionKept = this.#closedCollectionKeptOf(rows);
    const sqlAllRows = closedCollectionKept?.rows ?? sqlRowsOf(rows, this);
    const definition =
      this.#rowsNarrowed?.rows.query.object.link === link
        ? sql`SELECT * FROM (${sqlAllRows}) WHERE ${this.#rowsNarrowed.condition}`
        : sqlAllRows;
    const namedRows = { rows, name: quoted(`_rows${this.#namedRows.size}`), definition, closedCollectionKept };
    this.#namedRows.set(link, namedRows);
    return namedRows;
  }

  #sqlDefiningRows(): Sql {
    const definitions = [...this.#namedRows.values()].map(({ name, definition }) => sql`${name} AS (${definition})`);
    return joined(definitions, ", ");
  }

  #closedCollectionOf<C extends Blobs>(
    rows: C,
    sqlRows: Sql,
    sqlRowsGivenBy: (collection: Blobs) => Sql,
  ): ClosedCollection<C> {
    const closedCollectionKeptOf = (collection: Blobs) => this.#namedRowsOf(collection).closedCollectionKept;
    const { rowsReached, blobsKept } = followLinks(rows, closedCollectionKeptOf);
    const blobsReached = rowsReached.map((each) =>
      sqlBlobsOf(each.rowSchema, closedCollectionKeptOf(each)?.rows ?? sqlRowsGivenBy(each)),
    );
    return new ClosedCollection(rows, this.store.blobsAtRevision(this.revisions.upTo), sqlRows, [
      ...blobsReached,
      ...blobsKept,
    ]);
  }

  /** why: named of the grouping alone and not of where it is read, so rows are written once wherever they are read. */
  keyColumnOf({ query }: Grouping): Sql {
    const { link } = query.object;
    const column = this.#keyColumns.get(link) ?? verbatim(`group${this.#keyColumns.size}`);
    this.#keyColumns.set(link, column);
    return column;
  }

  /**
   * why: a statement tells the rows of every group at once, each beside the key of its group, so what
   * reads the rows of a group carries that key up to where the rows given of each group are put together.
   */
  keysOf(groupsRead: readonly Grouping[], row: Sql): Sql[] {
    return groupsRead.map((grouping) => sql`${row}.${this.keyColumnOf(grouping)}`);
  }
}

function sqlRowsOf(collection: Blobs, statement: Statement): Sql {
  switch (collectionKeptByStore(collection)) {
    case "heldBlobs":
      return sqlHeldBlobs(statement);
    case "committedBlobs":
      return sqlCommittedBlobs(statement);
  }
  const { query } = collection;
  switch (query.of) {
    case "input":
      return sqlInput(collection, statement);
    case "membersOf":
      return sqlMembersOf(query, collection, statement);
    case "rowsOfFunction":
      return sqlRowsOfFunction(query, collection, statement);
    case "linkRows":
      return sqlLinked(collection, sqlLinkRows(query, statement));
    case "membersLinkedAt":
      return sqlMembersLinkedAt(query, collection, statement);
    case "rowsUnion":
      return sqlRowsPutTogether(
        query,
        collection,
        query.rows.map((rows) => statement.nameRows(rows)),
        statement,
      );
    case "rowsOfEachGroup":
      return sqlRowsPutTogether(query, collection, [statement.nameRows(query.membersGiven)], statement);
    case "rowsTaking":
      return sqlLinked(collection, sqlRowsTaken(query, statement));
    case "rowsJoinedAt":
      return sqlLinked(collection, sqlRowsJoined(query, statement));
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return sqlLinked(collection, sqlRowsReached(query, statement));
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
      return sqlLinked(collection, sqlRowsJoinedBySame(query, statement));
    case "rowsOrderedBy":
      return sqlLinked(collection, sqlRowsOrdered(query, statement));
    case "rowsUnnestedAt":
      return sqlLinked(collection, sqlRowsUnnested(query, statement));
    case "rowsOfGroup":
      return sqlRowsOfGroup(query, statement);
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
      return sqlRowsKept(query, statement);
    case "closureOf":
      return sqlClosureOf(query, statement);
    case "membersBoundTo":
      throw refusalOfBinding();
  }
}
