import type { Blobs, RowsOfEachGroup, RowsOfGroup, RowsUnion } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsBesideLinkAt, fieldNamesOfMembers } from "./columns.ts";
import type { Statement } from "./statement.ts";

export function sqlRowsOfGroup(expression: RowsOfGroup, statement: Statement): Sql {
  const rows = statement.nameRows(expression.rows);
  const key = sql`grouped.${columnOf(expression.field)} AS ${statement.keyColumnOf(expression)}`;
  return sql`SELECT grouped.*, ${key} FROM ${rows} grouped`;
}

type RowsPutTogether = RowsUnion | RowsOfEachGroup;

const columnsPutTogetherBy = (expression: RowsPutTogether, collection: Blobs): Sql[] => [
  columnOf(),
  ...fieldNamesOfMembers(collection).flatMap((fieldName) => [
    columnOf(fieldName),
    ...columnsBesideLinkAt(expression, fieldName),
  ]),
];

export function sqlRowsPutTogether(
  expression: RowsPutTogether,
  collection: Blobs,
  rows: readonly Sql[],
  statement: Statement,
): Sql {
  // why: the columns are named, as a union takes them by their places, and rows taken of others have theirs
  // in the order they were told. The key of a group whose rows are all put together here is left out, so a
  // row that two groups give is one row.
  const columns = joined(
    [
      ...columnsPutTogetherBy(expression, collection).map((column) => sql`given.${column}`),
      ...statement.keysOf(expression.groupsRead, verbatim("given")),
    ],
    ", ",
  );
  return joined(
    rows.map((each) => sql`SELECT DISTINCT ${columns} FROM ${each} given`),
    " UNION ",
  );
}
