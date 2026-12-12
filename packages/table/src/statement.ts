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
import { sqlObjectsOf, sqlRowsOfFunction, sqlRowsOfSchema } from "./rows-of-links.ts";
import { sqlRowsTaken } from "./taken-fields.ts";
import { sqlRowsUnnested } from "./unnesting.ts";

/**
 * why: each node of the expression is written once, at the head of the statement, and the places reading it go by
 * its name. Written into each place, the statement would hold a copy of the node for each, which SQLite works out
 * apart; under one name, SQLite can choose to work it out once.
 */
export class Statement {
  readonly blobCount: number;
  readonly functions: FunctionTable;
  readonly #nameOfRows: Sql;
  readonly #tables = new Map<Link<unknown>, FilledTable>();
  readonly #names = new Map<RowsExpression, Sql>();
  readonly #keyColumns = new Map<RowsOfGroup, Sql>();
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
    const existingName = this.#names.get(rows);
    if (existingName !== undefined) return existingName;
    const definition = sqlRowsOf(rows, this);
    const name = quoted(`_rows${this.#names.size}`);
    this.#names.set(rows, name);
    this.#definitions.push(sql`${name} AS (${definition})`);
    return name;
  }

  /** why: named of the group alone and not of where it is read, so a node is written once wherever it is read. */
  keyColumnOf(group: RowsOfGroup): Sql {
    const column = this.#keyColumns.get(group) ?? verbatim(`group${this.#keyColumns.size}`);
    this.#keyColumns.set(group, column);
    return column;
  }

  keysOf(groups: readonly RowsOfGroup[], row: Sql): Sql[] {
    return groups.map((group) => sql`${row}.${this.keyColumnOf(group)}`);
  }
}

function sqlRowsOf(expression: RowsExpression, statement: Statement): Sql {
  switch (expression.of) {
    case "heldBlobs":
      return sqlLinked(expression, sqlHeldBlobs(statement));
    case "placedBlobs":
      return sqlPlacedBlobs(statement);
    case "rowsOf":
      return sqlRowsOfSchema(expression, statement);
    case "rowsOfFunction":
      return sqlRowsOfFunction(expression, statement);
    case "rowsOfObjects":
      return sqlLinked(expression, sqlObjectsOf(expression, statement));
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
