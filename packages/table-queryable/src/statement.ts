import type { Link } from "@estoc/object";
import type { FunctionTable, Grouping, Query } from "@estoc/query";
import { joined, quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { ClosedSelection } from "./closed-selection.ts";
import { sqlClosureOf } from "./closures.ts";
import type { FilledTable } from "./filled-tables.ts";
import { followLinks, type RowsBesideLink } from "./followed-links.ts";
import { sqlRowsOfGroup, sqlRowsPutTogether } from "./groups.ts";
import { sqlRowsJoined, sqlRowsJoinedBySame, sqlRowsReached } from "./joins.ts";
import { sqlRowsKept } from "./kept-rows.ts";
import { sqlBlobsOf, sqlLinked } from "./object-functions.ts";
import { sqlRowsOrdered } from "./ordering.ts";
import { sqlLinkRows, sqlMembersOf, sqlRowsOfFunction } from "./rows-of-collection.ts";
import type { StatementInput } from "./statement-input.ts";
import { sqlMembersLinkedAt, sqlRowsLinkedAt, sqlRowsTaken } from "./taken-fields.ts";
import { sqlRowsUnnested } from "./unnesting.ts";

export interface ClosedSelectionPutAside<C extends Query> {
  readonly closedSelection: ClosedSelection<C>;
  readonly sqlCreatingTables: readonly Sql[];
  readonly sqlDroppingTables: readonly Sql[];
}

export interface RowsNarrowed {
  readonly rows: Query;
  readonly condition: Sql;
}

export interface TableFilledOfMembers {
  readonly table: FilledTable;
  readonly query: Query;
}

interface NamedRows {
  readonly rows: Query;
  readonly name: Sql;
  readonly definition: Sql;
  readonly closedSelectionKept: ClosedSelection | undefined;
}

export class Statement {
  readonly input: StatementInput;
  readonly functions: FunctionTable;
  readonly #closedSelectionKeptOf: (rows: Query) => ClosedSelection | undefined;
  readonly #rowsNarrowed: RowsNarrowed | undefined;
  readonly #rows: Query;
  readonly #tables = new Map<Link<unknown>, FilledTable>();
  readonly #tablesFilledOfMembers = new Map<string, TableFilledOfMembers>();
  readonly #namedRows = new Map<Link<unknown>, NamedRows>();
  readonly #rowsToStore = new Set<Link<unknown>>();
  readonly #keyColumns = new Map<Link<unknown>, Sql>();

  constructor(
    rows: Query,
    input: StatementInput,
    functions: FunctionTable,
    closedSelectionKeptOf: (rows: Query) => ClosedSelection | undefined,
    rowsNarrowed?: RowsNarrowed,
  ) {
    this.input = input;
    this.functions = functions;
    this.#closedSelectionKeptOf = closedSelectionKeptOf;
    this.#rowsNarrowed = rowsNarrowed;
    this.#rows = rows;
    this.nameRows(rows);
  }

  get tables(): Iterable<FilledTable> {
    return this.#tables.values();
  }

  get tablesFilledOfMembers(): Iterable<TableFilledOfMembers> {
    return this.#tablesFilledOfMembers.values();
  }

  get rowsDependenciesFirst(): Query[] {
    return [...this.#namedRows.values()].map(({ rows }) => rows);
  }

  sqlReading(columns: Sql, rows: Query = this.#rows): Sql {
    const nameOfRows = this.nameRows(rows);
    return sql`WITH ${this.#sqlDefiningRows()} SELECT ${columns} FROM ${nameOfRows}`;
  }

  /**
   * why: rows that no table keeps are put in one of their own and not named in the statement that reads them all,
   * since SQLite copies what is named into each place that reads it, and refuses too many copies.
   */
  putAsideClosedSelectionOf<C extends Query>(
    rows: C,
    sqlRows: Sql = this.sqlReading(sql`*`, rows),
  ): ClosedSelectionPutAside<C> {
    const tables: { readonly name: Sql; readonly sqlRows: Sql }[] = [];
    const putAside = (sqlRowsRead: Sql): Sql => {
      const name = sql`temp.${quoted(`_closedSelection${tables.length}`)}`;
      tables.push({ name, sqlRows: sqlRowsRead });
      return sql`SELECT * FROM ${name}`;
    };
    const sqlRowsPutAside = (query: Query): Sql => putAside(this.sqlReading(sql`*`, query));
    return {
      closedSelection: this.#closedSelectionOf(rows, putAside(sqlRows), sqlRowsPutAside),
      sqlCreatingTables: tables.map(({ name, sqlRows }) => sql`CREATE TABLE ${name} AS ${sqlRows}`),
      sqlDroppingTables: tables.map(({ name }) => sql`DROP TABLE ${name}`),
    };
  }

  nameTable(table: FilledTable): Sql {
    this.#tables.set(table.definition, table);
    return table.name;
  }

  /**
   * why: a collection may have members that the tables are not filled of, and what is given of those is kept as
   * the collection is read.
   */
  nameTableGivenOf(table: FilledTable, query: Query): Sql {
    if (this.input.hasFilledTablesOf(query)) return this.nameTable(table);
    // why: the rows of the query are named first, so the tables that they read come before this one.
    this.nameRows(query);
    const key = JSON.stringify([table.definition, query.node.object.link]);
    this.#tablesFilledOfMembers.set(key, { table, query });
    return table.name;
  }

  nameRows(rows: Query): Sql {
    return this.#namedRowsOf(rows).name;
  }

  /**
   * why: SQLite finds the rows that a join looks up by an index of a column that it has stored. A link worked out where
   * it is read has none, so it would be worked out again for each pair of rows compared.
   */
  nameRowsStored(rows: Query): Sql {
    const { name, closedSelectionKept } = this.#namedRowsOf(rows);
    if (closedSelectionKept === undefined) this.#rowsToStore.add(rows.node.object.link);
    return name;
  }

  closedSelectionOf(rows: Query): ClosedSelection {
    const sqlRowsNamed = (query: Query): Sql => sql`SELECT * FROM ${this.nameRows(query)}`;
    return this.#closedSelectionOf(rows, sqlRowsNamed(rows), sqlRowsNamed);
  }

  #namedRowsOf(rows: Query): NamedRows {
    const { link } = rows.node.object;
    const existingRows = this.#namedRows.get(link);
    if (existingRows !== undefined) return existingRows;
    const closedSelectionKept = this.#closedSelectionKeptOf(rows);
    const sqlAllRows = closedSelectionKept?.rows ?? sqlRowsOf(rows, this);
    const definition =
      this.#rowsNarrowed?.rows.node.object.link === link
        ? sql`SELECT * FROM (${sqlAllRows}) WHERE ${this.#rowsNarrowed.condition}`
        : sqlAllRows;
    const namedRows = { rows, name: quoted(`_rows${this.#namedRows.size}`), definition, closedSelectionKept };
    this.#namedRows.set(link, namedRows);
    return namedRows;
  }

  #sqlDefiningRows(): Sql {
    const definitions = [...this.#namedRows].map(
      ([link, { name, definition }]) =>
        sql`${name} AS ${verbatim(this.#rowsToStore.has(link) ? "MATERIALIZED" : "")} (${definition})`,
    );
    return joined(definitions, ", ");
  }

  #closedSelectionOf<C extends Query>(
    rows: C,
    sqlRows: Sql,
    sqlRowsGivenBy: (query: Query) => Sql,
  ): ClosedSelection<C> {
    const closedSelectionKeptOf = (query: Query) => this.#namedRowsOf(query).closedSelectionKept;
    const { besideLinksOfStart, rowsReached, blobsKept } = followLinks(rows, closedSelectionKeptOf);
    const sqlBlobsBeside = (sqlRowsLinking: Sql, besideLinks: readonly RowsBesideLink[]): Sql[] =>
      besideLinks.map((beside) =>
        sqlBlobsOf(beside.rows.rowSchema, sqlRowsLinkedAt(beside.field, beside.rows, sqlRowsLinking)),
      );
    const blobsReached = rowsReached.flatMap((reached) => {
      const sqlRowsRead = closedSelectionKeptOf(reached.rows)?.rows ?? sqlRowsGivenBy(reached.rows);
      return [sqlBlobsOf(reached.rows.rowSchema, sqlRowsRead), ...sqlBlobsBeside(sqlRowsRead, reached.besideLinks)];
    });
    const blobs = [...sqlBlobsBeside(sqlRows, besideLinksOfStart), ...blobsReached, ...blobsKept];
    return new ClosedSelection(rows, this.input, sqlRows, blobs);
  }

  /** why: named of the grouping alone and not of where it is read, so rows are written once wherever they are read. */
  keyColumnOf({ node }: Grouping): Sql {
    const { link } = node.object;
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

function sqlRowsOf(query: Query, statement: Statement): Sql {
  const sqlMembersKept = statement.input.sqlMembersKeptOf(query);
  if (sqlMembersKept !== undefined) return sqlMembersKept;
  const { node } = query;
  switch (node.of) {
    case "input":
      return statement.input.sqlMembersReadAs(query);
    case "membersOf":
      return sqlMembersOf(node, query, statement);
    case "rowsOfFunction":
      return sqlRowsOfFunction(node, query, statement);
    case "linkRows":
      return sqlLinked(query, sqlLinkRows(node, statement));
    case "membersLinkedAt":
      return sqlMembersLinkedAt(node, query, statement);
    case "rowsUnion":
      return sqlRowsPutTogether(
        node,
        query,
        node.rows.map((rows) => statement.nameRows(rows)),
        statement,
      );
    case "rowsOfEachGroup":
      return sqlRowsPutTogether(node, query, [statement.nameRows(node.membersGiven)], statement);
    case "rowsTaking":
      return sqlLinked(query, sqlRowsTaken(node, statement));
    case "rowsJoinedAt":
      return sqlLinked(query, sqlRowsJoined(node, statement));
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return sqlLinked(query, sqlRowsReached(node, statement));
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
      return sqlLinked(query, sqlRowsJoinedBySame(node, statement));
    case "rowsOrderedBy":
      return sqlLinked(query, sqlRowsOrdered(node, statement));
    case "rowsUnnestedAt":
      return sqlLinked(query, sqlRowsUnnested(node, statement));
    case "rowsOfGroup":
      return sqlRowsOfGroup(node, statement);
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
      return sqlRowsKept(node, statement);
    case "closureOf":
      return sqlClosureOf(node, statement);
  }
}
