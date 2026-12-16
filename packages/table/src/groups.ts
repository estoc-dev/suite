import type { Blobs, RowsOfEachGroup, RowsOfGroup, RowsUnion } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsBesideLinkAt, fieldNamesOfMembers } from "./columns.ts";
import type { Statement } from "./statement.ts";

export function sqlRowsOfGroup(query: RowsOfGroup, statement: Statement): Sql {
  const { rows, field } = query.grouping.query;
  const key = sql`grouped.${columnOf(field)} AS ${statement.keyColumnOf(query.grouping)}`;
  return sql`SELECT grouped.*, ${key} FROM ${statement.nameRows(rows)} grouped`;
}

type RowsPutTogether = RowsUnion | RowsOfEachGroup;

export const columnsPutTogetherBy = (query: RowsPutTogether, collection: Blobs): Sql[] => [
  columnOf(),
  ...fieldNamesOfMembers(collection).flatMap((fieldName) => [
    columnOf(fieldName),
    ...columnsBesideLinkAt(query, fieldName),
  ]),
];

export function sqlRowsPutTogether(
  query: RowsPutTogether,
  collection: Blobs,
  rows: readonly Sql[],
  statement: Statement,
): Sql {
  // why: the columns are named, as a union takes them by their places, and rows of one schema taken of others
  // may have theirs in different orders.
  // why: the key of a group whose rows are all put together here is left out, so a row that two groups give is
  // one row.
  const columns = joined(
    [
      ...columnsPutTogetherBy(query, collection).map((column) => sql`given.${column}`),
      ...statement.keysOf(query.groupsRead, verbatim("given")),
    ],
    ", ",
  );
  return joined(
    rows.map((each) => sql`SELECT DISTINCT ${columns} FROM ${each} given`),
    " UNION ",
  );
}
