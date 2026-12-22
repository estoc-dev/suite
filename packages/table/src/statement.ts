import type { Blob, Link, SchemaObject } from "@estoc/object";
import { type Blobs, type FunctionTable, type Grouping, isGrouping, isRows, type Rows } from "@estoc/query";
import { joined, quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { sqlCommittedBlobs, sqlHeldBlobs } from "./blob-rows.ts";
import type { ClosedRows } from "./closed-rows.ts";
import { isHeldInBlobs, requireReadOfTables } from "./collection-query.ts";
import type { FilledTable } from "./filled-tables.ts";
import { sqlRowsOfGroup, sqlRowsPutTogether } from "./groups.ts";
import { sqlRowsJoined, sqlRowsJoinedBySame, sqlRowsReached } from "./joins.ts";
import { sqlRowsKept } from "./kept-rows.ts";
import { sqlRowsAndMissingBlobs } from "./missing-blobs.ts";
import { sqlBlobsOf, sqlLinked } from "./object-functions.ts";
import { sqlRowsOrdered } from "./ordering.ts";
import { sqlLinkRows, sqlMembersOf, sqlRowsOfFunction } from "./rows-of-collection.ts";
import { sqlMembersLinkedAt, sqlRowsTaken } from "./taken-fields.ts";
import { sqlRowsUnnested } from "./unnesting.ts";

export interface RevisionRange {
  readonly after: number;
  readonly upTo: number;
}

interface NamedRows {
  readonly rows: Blobs;
  readonly name: Sql;
  readonly definition: Sql;
}

/** why: a collection read in several places is named once, so SQLite can work its rows out once for all of them. */
export class Statement {
  readonly revisions: RevisionRange;
  readonly functions: FunctionTable;
  readonly #sqlKeptRowsOf: (rows: Blobs) => Sql | undefined;
  readonly #rows: Blobs;
  readonly #tables = new Map<Link<unknown>, FilledTable>();
  readonly #namedRows = new Map<Link<unknown>, NamedRows>();
  readonly #blobsClosingRows = new Map<Link<unknown>, ReadonlySet<Sql>>();
  readonly #keyColumns = new Map<Link<unknown>, Sql>();

  constructor(
    rows: Blobs,
    revisions: RevisionRange,
    functions: FunctionTable,
    sqlKeptRowsOf: (rows: Blobs) => Sql | undefined,
  ) {
    requireReadOfTables(rows);
    this.revisions = revisions;
    this.functions = functions;
    this.#sqlKeptRowsOf = sqlKeptRowsOf;
    this.#rows = rows;
    this.nameRows(rows);
  }

  get tables(): Iterable<FilledTable> {
    return this.#tables.values();
  }

  get rowsDependenciesFirst(): Blobs[] {
    return [...this.#namedRows.values()].map(({ rows }) => rows);
  }

  sqlReading(columns: Sql, rows: Blobs = this.#rows): Sql {
    const nameOfRows = this.nameRows(rows);
    return sql`WITH ${this.#sqlDefiningRows(sql`AS`)} SELECT ${columns} FROM ${nameOfRows}`;
  }

  /**
   * why: the rows are materialized, as each collection is read for its blobs beside what else reads it, and SQLite may
   * otherwise work its rows out anew for each.
   */
  sqlReadingWithMissingBlobs(rows: Rows<SchemaObject>, schemas: readonly Blob[]): Sql {
    const closedRows = this.#closedRowsOf(rows);
    const rowsAndMissingBlobs = sqlRowsAndMissingBlobs(rows.rowSchema, closedRows, schemas, this.revisions.upTo);
    return sql`WITH ${this.#sqlDefiningRows(sql`AS MATERIALIZED`)} SELECT * FROM (${rowsAndMissingBlobs})`;
  }

  nameTable(table: FilledTable): Sql {
    this.#tables.set(table.definition, table);
    return table.name;
  }

  nameRows(rows: Blobs): Sql {
    const { link } = rows.query.object;
    const existingRows = this.#namedRows.get(link);
    if (existingRows !== undefined) return existingRows.name;
    const definition = this.#sqlKeptRowsOf(rows) ?? sqlRowsOf(rows, this);
    const name = quoted(`_rows${this.#namedRows.size}`);
    this.#namedRows.set(link, { rows, name, definition });
    return name;
  }

  #sqlDefiningRows(as: Sql): Sql {
    const definitions = [...this.#namedRows.values()].map(({ name, definition }) => sql`${name} ${as} (${definition})`);
    return joined(definitions, ", ");
  }

  #closedRowsOf(rows: Blobs): ClosedRows {
    return { rows: sql`SELECT * FROM ${this.nameRows(rows)}`, blobs: this.#blobsClosing(rows) };
  }

  /** why: a row links to rows that it is given of, or to what those link to, so what closes those closes it. */
  #blobsClosing(dependency: Blobs | Grouping): ReadonlySet<Sql> {
    if (isGrouping(dependency)) return this.#blobsClosing(dependency.query.rows);
    const { query } = dependency;
    if (isHeldInBlobs(query)) return new Set();
    const existingBlobs = this.#blobsClosingRows.get(query.object.link);
    if (existingBlobs !== undefined) return existingBlobs;
    const ownBlobs = isRows(dependency)
      ? [sqlBlobsOf(dependency.rowSchema, sql`SELECT * FROM ${this.nameRows(dependency)}`)]
      : [];
    const blobs = new Set([...ownBlobs, ...query.dependencies.flatMap((each) => [...this.#blobsClosing(each)])]);
    this.#blobsClosingRows.set(query.object.link, blobs);
    return blobs;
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
  }
}
