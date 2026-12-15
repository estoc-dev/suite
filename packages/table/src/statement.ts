import type { Link } from "@estoc/object";
import type { Blobs, FunctionTable, Grouping } from "@estoc/query";
import { joined, quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { sqlCommittedBlobs, sqlHeldBlobs } from "./blob-rows.ts";
import { requireReadOfTables } from "./collection-query.ts";
import type { FilledTable } from "./filled-tables.ts";
import { sqlRowsOfGroup, sqlRowsPutTogether } from "./groups.ts";
import { sqlRowsJoined, sqlRowsJoinedBySame, sqlRowsReached } from "./joins.ts";
import { sqlRowsKept } from "./kept-rows.ts";
import { sqlRowsOrdered } from "./ordering.ts";
import { sqlLinked } from "./row-link.ts";
import { sqlLinkRows, sqlMembersOf, sqlRowsOfFunction } from "./rows-of-collection.ts";
import { sqlMembersLinkedAt, sqlRowsTaken } from "./taken-fields.ts";
import { sqlRowsUnnested } from "./unnesting.ts";

interface NamedRows {
  readonly rows: Blobs;
  readonly name: Sql;
  readonly definition: Sql;
}

/**
 * why: the rows of each link in the query are written once, at the head of the statement, and the places
 * reading them go by their name. Written into each place, the statement would hold a copy for each, which SQLite
 * works out apart; under one name, SQLite can choose to work it out once.
 */
export class Statement {
  readonly revision: number;
  readonly functions: FunctionTable;
  readonly #sqlKeptRowsOf: (rows: Blobs) => Sql | undefined;
  readonly #nameOfRows: Sql;
  readonly #tables = new Map<Link<unknown>, FilledTable>();
  readonly #namedRows = new Map<Link<unknown>, NamedRows>();
  readonly #keyColumns = new Map<Link<unknown>, Sql>();

  constructor(
    rows: Blobs,
    revision: number,
    functions: FunctionTable,
    sqlKeptRowsOf: (rows: Blobs) => Sql | undefined,
  ) {
    requireReadOfTables(rows);
    this.revision = revision;
    this.functions = functions;
    this.#sqlKeptRowsOf = sqlKeptRowsOf;
    this.#nameOfRows = this.nameRows(rows);
  }

  get tables(): Iterable<FilledTable> {
    return this.#tables.values();
  }

  get rowsDependenciesFirst(): Blobs[] {
    return [...this.#namedRows.values()].map(({ rows }) => rows);
  }

  sqlReading(columns: Sql): Sql {
    const definitions = [...this.#namedRows.values()].map(({ name, definition }) => sql`${name} AS (${definition})`);
    return sql`WITH ${joined(definitions, ", ")} SELECT ${columns} FROM ${this.#nameOfRows}`;
  }

  nameTable(table: FilledTable): Sql {
    this.#tables.set(table.definition, table);
    return table.name;
  }

  nameRows(rows: Blobs): Sql {
    const { link } = rows.query.object;
    const existing = this.#namedRows.get(link);
    if (existing !== undefined) return existing.name;
    const definition = this.#sqlKeptRowsOf(rows) ?? sqlRowsOf(rows, this);
    const name = quoted(`_rows${this.#namedRows.size}`);
    this.#namedRows.set(link, { rows, name, definition });
    return name;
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
  const { query } = collection;
  switch (query.of) {
    case "heldBlobs":
      return sqlHeldBlobs(statement);
    case "committedBlobs":
      return sqlCommittedBlobs(statement);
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
      return sqlRowsPutTogether(query, collection, [statement.nameRows(query.given)], statement);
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
  }
}
