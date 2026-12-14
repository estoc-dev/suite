import type { Link } from "@estoc/object";
import type { Blobs, FunctionTable, Grouping } from "@estoc/query";
import { joined, quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { sqlHeldBlobs, sqlPlacedBlobs } from "./blob-rows.ts";
import type { FilledTable } from "./filled-tables.ts";
import { requireReadOfTables } from "./formula.ts";
import { sqlRowsOfGroup, sqlRowsPutTogether } from "./groups.ts";
import { sqlRowsJoined, sqlRowsJoinedBySame, sqlRowsReached } from "./joins.ts";
import { sqlRowsKept } from "./kept-rows.ts";
import { sqlRowsOrdered } from "./ordering.ts";
import { sqlLinked } from "./row-link.ts";
import { sqlLinkRows, sqlMembersOf, sqlRowsOfFunction } from "./rows-of-collection.ts";
import { sqlMembersLinkedAt, sqlRowsTaken } from "./taken-fields.ts";
import { sqlRowsUnnested } from "./unnesting.ts";

/**
 * why: the rows of each link in the formula are written once, at the head of the statement, and the places
 * reading them go by their name. Written into each place, the statement would hold a copy for each, which SQLite
 * works out apart; under one name, SQLite can choose to work it out once.
 */
export class Statement {
  readonly blobCount: number;
  readonly functions: FunctionTable;
  readonly #nameOfRows: Sql;
  readonly #tables = new Map<Link<unknown>, FilledTable>();
  readonly #names = new Map<Link<unknown>, Sql>();
  readonly #keyColumns = new Map<Link<unknown>, Sql>();
  readonly #definitions: Sql[] = [];

  constructor(rows: Blobs, blobCount: number, functions: FunctionTable) {
    requireReadOfTables(rows);
    this.blobCount = blobCount;
    this.functions = functions;
    this.#nameOfRows = this.nameRows(rows);
  }

  get tables(): Iterable<FilledTable> {
    return this.#tables.values();
  }

  sqlReading(columns: Sql): Sql {
    return sql`WITH ${joined(this.#definitions, ", ")} SELECT ${columns} FROM ${this.#nameOfRows}`;
  }

  nameTable(table: FilledTable): Sql {
    this.#tables.set(table.definition, table);
    return table.name;
  }

  nameRows(rows: Blobs): Sql {
    const { link } = rows.formula.object;
    const existingName = this.#names.get(link);
    if (existingName !== undefined) return existingName;
    const definition = sqlRowsOf(rows, this);
    const name = quoted(`_rows${this.#names.size}`);
    this.#names.set(link, name);
    this.#definitions.push(sql`${name} AS (${definition})`);
    return name;
  }

  /** why: named of the grouping alone and not of where it is read, so rows are written once wherever they are read. */
  keyColumnOf({ formula }: Grouping): Sql {
    const { link } = formula.object;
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
  const { formula } = collection;
  switch (formula.of) {
    case "heldBlobs":
      return sqlHeldBlobs(statement);
    case "placedBlobs":
      return sqlPlacedBlobs(statement);
    case "membersOf":
      return sqlMembersOf(formula, collection, statement);
    case "rowsOfFunction":
      return sqlRowsOfFunction(formula, collection, statement);
    case "linkRows":
      return sqlLinked(collection, sqlLinkRows(formula, statement));
    case "membersLinkedAt":
      return sqlMembersLinkedAt(formula, collection, statement);
    case "rowsUnion":
      return sqlRowsPutTogether(
        formula,
        collection,
        formula.rows.map((rows) => statement.nameRows(rows)),
        statement,
      );
    case "rowsOfEachGroup":
      return sqlRowsPutTogether(formula, collection, [statement.nameRows(formula.given)], statement);
    case "rowsTaking":
      return sqlLinked(collection, sqlRowsTaken(formula, statement));
    case "rowsJoinedAt":
      return sqlLinked(collection, sqlRowsJoined(formula, statement));
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return sqlLinked(collection, sqlRowsReached(formula, statement));
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
      return sqlLinked(collection, sqlRowsJoinedBySame(formula, statement));
    case "rowsOrderedBy":
      return sqlLinked(collection, sqlRowsOrdered(formula, statement));
    case "rowsUnnestedAt":
      return sqlLinked(collection, sqlRowsUnnested(formula, statement));
    case "rowsOfGroup":
      return sqlRowsOfGroup(formula, statement);
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
      return sqlRowsKept(formula, statement);
  }
}
