import type { RowsExpression } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsLinkedAt } from "./columns.ts";
import { groupsReadBy } from "./expression.ts";
import type { Statement } from "./statement.ts";

type UnnestedRows = Extract<RowsExpression, { readonly of: "rowsUnnestedAt" }>;

export function sqlRowsUnnested({ rows, object }: UnnestedRows, statement: Statement): Sql {
  const columns = [
    ...columnsLinkedAt("row", rows, verbatim("opened")),
    sql`held.key AS ${columnOf("index")}`,
    sql`held.value AS ${columnOf("item")}`,
    ...statement.keysOf(groupsReadBy(rows), verbatim("opened")),
  ];
  return sql`
    SELECT ${joined(columns, ", ")}
    FROM ${statement.nameRows(rows)} opened
    JOIN json_each(opened.${columnOf(object.data.field)}) held`;
}
