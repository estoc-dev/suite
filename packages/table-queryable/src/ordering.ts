import type { Query, QueryNode } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsLinkedAt, fieldColumnsLinkedAt, fieldNamesOf } from "./columns.ts";
import { sqlValueComparedOf } from "./list-order.ts";
import { sqlLinked } from "./object-functions.ts";
import type { Statement } from "./statement.ts";

type OrderedRows = Extract<QueryNode, { readonly of: "rowsOrderedBy" }>;

const sqlClause = (keywords: "PARTITION BY" | "ORDER BY", values: readonly Sql[]): Sql =>
  values.length === 0 ? sql`` : sql`${verbatim(keywords)} ${joined(values, ", ")}`;

/** why: the link of a row made of others is worked out wherever it is read, and any other link is there to read. */
function isLinkWorkedOutWhereRead({ node }: Query): boolean {
  if (node.rowsKeptOf !== undefined) return isLinkWorkedOutWhereRead(node.rowsKeptOf);
  switch (node.of) {
    case "linkRows":
    case "rowsTaking":
    case "rowsJoinedAt":
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
    case "rowsOrderedBy":
    case "rowsUnnestedAt":
      return true;
    default:
      return false;
  }
}

/**
 * - why: rows that hold the same under each field of `by` go by their other fields, so they are in one
 *   order each time they are read. Rows of one schema that hold the same under every field are one row.
 * - why: SQLite works out each column beside a row number for every row, so a link worked out where it is read is
 *   worked out of the fields of a row already numbered, and what keeps some of the rows has it worked out for
 *   those alone.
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
  const keys = statement.keysOf(rows.node.groupsRead, verbatim("ordered"));
  const window = joined([sqlClause("PARTITION BY", keys), sqlClause("ORDER BY", values)], " ");
  const isLinkedOnceNumbered = isLinkWorkedOutWhereRead(rows);
  const columnsOfRow = isLinkedOnceNumbered ? fieldColumnsLinkedAt : columnsLinkedAt;
  const columns = [
    sql`row_number() OVER (${window}) - 1 AS ${columnOf("index")}`,
    ...columnsOfRow("row", rows, verbatim("ordered")),
    ...keys,
  ];
  const sqlNumbered = sql`SELECT ${joined(columns, ", ")} FROM ${statement.nameRows(rows)} ordered`;
  return isLinkedOnceNumbered ? sqlLinked(rows, sqlNumbered, "row") : sqlNumbered;
}
