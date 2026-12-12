import type { RowsExpression, RowsOfEachGroup, RowsUnion } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsBesideLinkAt, fieldNamesOf } from "./columns.ts";
import { type GroupRows, groupsReadBy } from "./expression.ts";
import type { Statement } from "./statement.ts";

export function sqlRowsOfGroup(expression: GroupRows, statement: Statement): Sql {
  const rows = statement.nameRows(expression.rows);
  const key = sql`grouped.${columnOf(expression.field)} AS ${statement.keyColumnOf(expression)}`;
  return sql`SELECT grouped.*, ${key} FROM ${rows} grouped`;
}

type RowsPutTogether = RowsUnion<RowsExpression> | RowsOfEachGroup<RowsExpression>;

const columnsPutTogetherBy = (rows: RowsPutTogether): Sql[] => [
  columnOf(),
  ...fieldNamesOf(rows.rowSchema).flatMap((fieldName) => [
    columnOf(fieldName),
    ...columnsBesideLinkAt(rows, fieldName),
  ]),
];

export function sqlRowsPutTogether(expression: RowsPutTogether, rows: readonly Sql[], statement: Statement): Sql {
  // why: the columns are named, as a union takes them by their places, and rows taken of others have theirs
  // in the order they were told. The key of a group whose rows are all put together here is left out, so a
  // row that two groups give is one row.
  const columns = joined(
    [
      ...columnsPutTogetherBy(expression).map((column) => sql`given.${column}`),
      ...statement.keysOf(groupsReadBy(expression), verbatim("given")),
    ],
    ", ",
  );
  return joined(
    rows.map((each) => sql`SELECT DISTINCT ${columns} FROM ${each} given`),
    " UNION ",
  );
}
