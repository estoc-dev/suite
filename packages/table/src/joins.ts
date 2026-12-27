import type { QueryNode } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsLinkedAt } from "./columns.ts";
import { linksOfObjectsTable } from "./filled-tables.ts";
import { isGroupAmong } from "./query-node.ts";
import type { Statement } from "./statement.ts";

type JoinedRows = Extract<QueryNode, { readonly of: "rowsJoinedAt" }>;

type ReachedRows = Extract<QueryNode, { readonly of: "rowsJoinedAtLinksOf" | "rowsJoinedAtClosureOf" }>;

type RowsJoinedBySame = Extract<QueryNode, { readonly of: "rowsJoinedWhere" | "rowsLeftJoinedWhere" }>;

const [leftRow, rightRow] = [verbatim("leftRow"), verbatim("rightRow")];

interface KeysJoined {
  readonly columns: readonly Sql[];
  readonly conditions: readonly Sql[];
}

/** why: a row of one group is joined to those of the same group alone, where the two sides read the rows of one. */
function keysJoinedOf(left: QueryNode, right: QueryNode, statement: Statement): KeysJoined {
  const [groupsOfBoth, groupsOnRightAlone] = [
    right.groupsRead.filter((group) => isGroupAmong(left.groupsRead, group)),
    right.groupsRead.filter((group) => !isGroupAmong(left.groupsRead, group)),
  ];
  return {
    columns: [...statement.keysOf(left.groupsRead, leftRow), ...statement.keysOf(groupsOnRightAlone, rightRow)],
    conditions: groupsOfBoth.map(
      (group) => sql`rightRow.${statement.keyColumnOf(group)} = leftRow.${statement.keyColumnOf(group)}`,
    ),
  };
}

export function sqlRowsJoined(node: JoinedRows, statement: Statement): Sql {
  const { left, right, field } = node;
  const keys = keysJoinedOf(left.node, right.node, statement);
  const columns = [
    ...columnsLinkedAt("left", left, leftRow),
    ...columnsLinkedAt("right", right, rightRow),
    ...keys.columns,
  ];
  const joinCondition = joined([sql`rightRow.${columnOf()} = leftRow.${columnOf(field)}`, ...keys.conditions], " AND ");
  return sql`
    SELECT ${joined(columns, ", ")}
    FROM ${statement.nameRows(left)} leftRow
    JOIN ${statement.nameRows(right)} rightRow ON ${joinCondition}`;
}

export function sqlRowsReached(node: ReachedRows, statement: Statement): Sql {
  const { left, field, membersLinked } = node;
  const closedSelection = statement.closedSelectionOf(membersLinked);
  const linksOfHeld = statement.nameTable(linksOfObjectsTable);
  const sqlLinksReached =
    node.of === "rowsJoinedAtLinksOf"
      ? closedSelection.sqlLinks(linksOfHeld)
      : closedSelection.sqlClosures(linksOfHeld);
  const columns = [
    ...columnsLinkedAt("left", left, leftRow),
    sql`reached.link AS ${columnOf("right")}`,
    ...statement.keysOf(left.node.groupsRead, leftRow),
  ];
  return sql`
    SELECT ${joined(columns, ", ")}
    FROM ${statement.nameRows(left)} leftRow
    JOIN (${sqlLinksReached}) reached ON reached.object = leftRow.${columnOf(field)}`;
}

export function sqlRowsJoinedBySame(node: RowsJoinedBySame, statement: Statement): Sql {
  const { left, right, same } = node;
  const keys = keysJoinedOf(left.node, right.node, statement);
  const columns = [
    ...columnsLinkedAt("left", left, leftRow),
    ...columnsLinkedAt("right", right, rightRow),
    ...keys.columns,
  ];
  const holdingSame = same.map(
    ({ data }) => sql`rightRow.${columnOf(data.rightField)} = leftRow.${columnOf(data.field)}`,
  );
  return sql`
    SELECT ${joined(columns, ", ")}
    FROM ${statement.nameRows(left)} leftRow
    ${verbatim(node.of === "rowsLeftJoinedWhere" ? "LEFT JOIN" : "JOIN")} ${statement.nameRows(right)} rightRow
      ON ${joined([...holdingSame, ...keys.conditions], " AND ")}`;
}
