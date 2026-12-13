import type { Link } from "@estoc/object";
import type { FunctionTable, RowsExpression, RowsOfGroup } from "@estoc/query";
import { joined, quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { sqlHeldBlobs, sqlPlacedBlobs } from "./blob-rows.ts";
import { requireReadOfTables } from "./expression.ts";
import type { FilledTable } from "./filled-tables.ts";
import { sqlRowsOfGroup, sqlRowsPutTogether } from "./groups.ts";
import { sqlRowsJoined, sqlRowsJoinedBySame, sqlRowsReached } from "./joins.ts";
import { sqlRowsKept } from "./kept-rows.ts";
import { sqlRowsOrdered } from "./ordering.ts";
import { sqlLinked } from "./row-link.ts";
import { sqlLinkRows, sqlObjectRows, sqlObjectsOf, sqlRowsOfFunction, sqlRowsOfSchema } from "./rows-of-links.ts";
import { sqlLinksAt, sqlRowsTaken } from "./taken-fields.ts";
import { sqlRowsUnnested } from "./unnesting.ts";

/**
 * why: the rows of each link in the expression are written once, at the head of the statement, and the places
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

  constructor(rows: RowsExpression, blobCount: number, functions: FunctionTable) {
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

  nameRows(rows: RowsExpression): Sql {
    const existingName = this.#names.get(rows.object.link);
    if (existingName !== undefined) return existingName;
    const definition = sqlRowsOf(rows, this);
    const name = quoted(`_rows${this.#names.size}`);
    this.#names.set(rows.object.link, name);
    this.#definitions.push(sql`${name} AS (${definition})`);
    return name;
  }

  /** why: named of the group alone and not of where it is read, so rows are written once wherever they are read. */
  keyColumnOf({ object }: RowsOfGroup): Sql {
    const column = this.#keyColumns.get(object.link) ?? verbatim(`group${this.#keyColumns.size}`);
    this.#keyColumns.set(object.link, column);
    return column;
  }

  /**
   * why: a statement tells the rows of every group at once, each beside the key of its group, so what
   * reads the rows of a group carries that key up to where the rows given of each group are put together.
   */
  keysOf(groups: readonly RowsOfGroup[], row: Sql): Sql[] {
    return groups.map((group) => sql`${row}.${this.keyColumnOf(group)}`);
  }
}

function sqlRowsOf(expression: RowsExpression, statement: Statement): Sql {
  switch (expression.of) {
    case "heldBlobs":
      return sqlHeldBlobs(statement);
    case "placedBlobs":
      return sqlPlacedBlobs(statement);
    case "rowsOf":
      return sqlRowsOfSchema(expression, statement);
    case "rowsOfFunction":
      return sqlRowsOfFunction(expression, statement);
    case "objectsOf":
      return sqlObjectsOf(expression, statement);
    case "objectRows":
      return sqlLinked(expression, sqlObjectRows(expression, statement));
    case "linkRows":
      return sqlLinked(expression, sqlLinkRows(expression, statement));
    case "linksAt":
      return sqlLinksAt(expression, statement);
    case "rowsUnion":
      return sqlRowsPutTogether(
        expression,
        expression.rows.map((rows) => statement.nameRows(rows)),
        statement,
      );
    case "rowsOfEachGroup":
      return sqlRowsPutTogether(expression, [statement.nameRows(expression.rows)], statement);
    case "rowsTaking":
      return sqlLinked(expression, sqlRowsTaken(expression, statement));
    case "rowsJoinedAt":
      return sqlLinked(expression, sqlRowsJoined(expression, statement));
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return sqlLinked(expression, sqlRowsReached(expression, statement));
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
      return sqlLinked(expression, sqlRowsJoinedBySame(expression, statement));
    case "rowsOrderedBy":
      return sqlLinked(expression, sqlRowsOrdered(expression, statement));
    case "rowsUnnestedAt":
      return sqlLinked(expression, sqlRowsUnnested(expression, statement));
    case "rowsOfGroup":
      return sqlRowsOfGroup(expression, statement);
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
      return sqlRowsKept(expression, statement);
  }
}
