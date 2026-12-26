import type { CollectionQuery } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsLinkedAt, fieldNamesOf } from "./columns.ts";
import { sqlValueComparedOf } from "./list-order.ts";
import type { Statement } from "./statement.ts";

type OrderedRows = Extract<CollectionQuery, { readonly of: "rowsOrderedBy" }>;

const sqlClause = (keywords: "PARTITION BY" | "ORDER BY", values: readonly Sql[]): Sql =>
  values.length === 0 ? sql`` : sql`${verbatim(keywords)} ${joined(values, ", ")}`;

/**
 * why: rows that hold the same under each field of `by` go by their other fields, so they are in one
 * order each time they are read. Rows of one schema that hold the same under every field are one row.
 */
export function sqlRowsOrdered({ rows, by }: OrderedRows, statement: Statement): Sql {
  const others = fieldNamesOf(rows.rowSchema).filter((name) => by.every(({ object }) => object.data.field !== name));
  // why: a column is named with its table, as SQLite may take a name in quotes that no column has for a string.
  const valueOrdered = (field: string): Sql => sqlValueComparedOf(rows.rowSchema, field, verbatim("ordered"));
  const values = [
    ...by.map(({ of, object }) =>
      of === "descending" ? sql`${valueOrdered(object.data.field)} DESC` : valueOrdered(object.data.field),
    ),
    ...others.map(valueOrdered),
  ];
  const keys = statement.keysOf(rows.query.groupsRead, verbatim("ordered"));
  const window = joined([sqlClause("PARTITION BY", keys), sqlClause("ORDER BY", values)], " ");
  const columns = [
    sql`row_number() OVER (${window}) - 1 AS ${columnOf("index")}`,
    ...columnsLinkedAt("row", rows, verbatim("ordered")),
    ...keys,
  ];
  return sql`SELECT ${joined(columns, ", ")} FROM ${statement.nameRows(rows)} ordered`;
}
