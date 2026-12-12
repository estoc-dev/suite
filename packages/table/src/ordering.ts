import type { RowsExpression } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsLinkedAt, fieldNamesOf } from "./columns.ts";
import { groupsReadBy } from "./expression.ts";
import type { Statement } from "./statement.ts";

type OrderedRows = Extract<RowsExpression, { readonly of: "rowsOrderedBy" }>;

/**
 * why: rows that hold the same under each field of `by` go by their other fields, so they are in one
 * order each time they are read. They go by their links last, as a schema may have no field to go by.
 */
export function sqlRowsOrdered({ rows, by }: OrderedRows, statement: Statement): Sql {
  const others = fieldNamesOf(rows.rowSchema).filter((name) => by.every(({ field }) => field !== name));
  // why: a column is named with its table, as SQLite may take a name in quotes that no column has for a string.
  const values = [
    ...by.map(({ field, direction }) =>
      direction === "descending" ? sql`ordered.${columnOf(field)} DESC` : sql`ordered.${columnOf(field)}`,
    ),
    ...others.map((field) => sql`ordered.${columnOf(field)}`),
  ];
  const order = joined([...values, sql`ordered.${columnOf()}`], ", ");
  const keys = statement.keysOf(groupsReadBy(rows), verbatim("ordered"));
  const groups = keys.length === 0 ? sql`` : sql`PARTITION BY ${joined(keys, ", ")} `;
  const columns = [
    sql`row_number() OVER (${groups}ORDER BY ${order}) - 1 AS ${columnOf("index")}`,
    ...columnsLinkedAt("row", rows, verbatim("ordered")),
    ...keys,
  ];
  return sql`SELECT ${joined(columns, ", ")} FROM ${statement.nameRows(rows)} ordered`;
}
