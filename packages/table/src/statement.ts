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
import { sqlMissingBlobs, sqlRowsTellingMissingLinks } from "./missing-blobs.ts";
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
    return sql`WITH ${this.#sqlDefiningRows()} SELECT ${columns} FROM ${nameOfRows}`;
  }

  sqlReadingRows(rows: Rows<SchemaObject>, schemas: readonly Blob[]): Sql {
    const sqlRows = sql`SELECT * FROM ${this.nameRows(rows)}`;
    const rowsTellingMissingLinks = sqlRowsTellingMissingLinks(rows.rowSchema, sqlRows, schemas, this.revisions.upTo);
    return sql`WITH ${this.#sqlDefiningRows()} SELECT * FROM (${rowsTellingMissingLinks})`;
  }

  /**
   * - why: the rows of each collection are put in a table of their own and not named in the statement that reads
   *   them all, since SQLite copies what is named into each place that reads it, and refuses too many copies.
   * - must: run what `sqlDroppingRowsPut` gives after these, in the same transaction.
   */
  sqlPuttingRowsAndReadingMissingBlobs(rows: Rows<SchemaObject>, schemas: readonly Blob[]): Sql[] {
    const missingBlobs = sqlMissingBlobs(rows.rowSchema, this.#closedRowsOf(rows), schemas, this.revisions.upTo);
    const sqlPuttingRows = [...this.#namedRows.values()].map(
      ({ name, definition }) => sql`CREATE TABLE temp.${name} AS ${definition}`,
    );
    return [...sqlPuttingRows, missingBlobs];
  }

  get sqlDroppingRowsPut(): Sql[] {
    return [...this.#namedRows.values()].map(({ name }) => sql`DROP TABLE temp.${name}`);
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

  #sqlDefiningRows(): Sql {
    const definitions = [...this.#namedRows.values()].map(({ name, definition }) => sql`${name} AS (${definition})`);
    return joined(definitions, ", ");
  }

  /**
   * why: the data of a row links into the closures of what the row is given of, so what the snapshot lacks of its closure
   * is among the rows gathered here and the schemas.
   */
  #closedRowsOf(rows: Blobs): ClosedRows {
    const blobs: Sql[] = [];
    const visited = new Set<Link<unknown>>();
    const visit = (dependency: Blobs | Grouping) => {
      const { object, dependencies } = dependency.query;
      if (visited.has(object.link)) return;
      visited.add(object.link);
      if (!isGrouping(dependency)) {
        if (isHeldInBlobs(dependency.query)) return;
        if (isRows(dependency))
          blobs.push(sqlBlobsOf(dependency.rowSchema, sql`SELECT * FROM ${this.nameRows(dependency)}`));
      }
      dependencies.forEach(visit);
    };
    visit(rows);
    return { rows: sql`SELECT * FROM ${this.nameRows(rows)}`, blobs };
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
