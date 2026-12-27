import type { Query, RowsOfEachGroup, RowsOfGroup, RowsUnion } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsBesideLinkAt, fieldNamesOfMembers } from "./columns.ts";
import type { Statement } from "./statement.ts";

export function sqlRowsOfGroup(node: RowsOfGroup, statement: Statement): Sql {
  const { rows, field } = node.grouping.node;
  const key = sql`grouped.${columnOf(field)} AS ${statement.keyColumnOf(node.grouping)}`;
  return sql`SELECT grouped.*, ${key} FROM ${statement.nameRows(rows)} grouped`;
}

type RowsPutTogether = RowsUnion | RowsOfEachGroup;

export const columnsPutTogetherBy = (node: RowsPutTogether, query: Query): Sql[] => [
  columnOf(),
  ...fieldNamesOfMembers(query).flatMap((fieldName) => [columnOf(fieldName), ...columnsBesideLinkAt(node, fieldName)]),
];

export function sqlRowsPutTogether(
  node: RowsPutTogether,
  query: Query,
  rows: readonly Sql[],
  statement: Statement,
): Sql {
  // why: the columns are named, as a union takes them by their places, and rows of one schema taken of others
  // may have theirs in different orders.
  // why: the key of a group whose rows are all put together here is left out, so a row that two groups give is
  // one row.
  const columns = joined(
    [
      ...columnsPutTogetherBy(node, query).map((column) => sql`given.${column}`),
      ...statement.keysOf(node.groupsRead, verbatim("given")),
    ],
    ", ",
  );
  return joined(
    rows.map((each) => sql`SELECT DISTINCT ${columns} FROM ${each} given`),
    " UNION ",
  );
}
