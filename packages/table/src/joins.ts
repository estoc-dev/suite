import type { RowsExpression } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, columnsLinkedAt } from "./columns.ts";
import { isGroupAmong } from "./expression.ts";
import { linksOfObjectsTable } from "./filled-tables.ts";
import type { Statement } from "./statement.ts";

type JoinedRows = Extract<RowsExpression, { readonly of: "rowsJoinedAt" }>;

type ReachedRows = Extract<RowsExpression, { readonly of: "rowsJoinedAtLinksOf" | "rowsJoinedAtClosureOf" }>;

type RowsJoinedBySame = Extract<RowsExpression, { readonly of: "rowsJoinedWhere" | "rowsLeftJoinedWhere" }>;

const [leftRow, rightRow] = [verbatim("leftRow"), verbatim("rightRow")];

interface KeysJoined {
  readonly columns: readonly Sql[];
  readonly conditions: readonly Sql[];
}

/** why: a row of one group is joined to those of the same group alone, where the two sides read the rows of one. */
function keysJoinedOf(left: RowsExpression, right: RowsExpression, statement: Statement): KeysJoined {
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

export function sqlRowsJoined(expression: JoinedRows, statement: Statement): Sql {
  const [left, right] = [expression.left.expression, expression.right.expression];
  const { field } = expression.object.data;
  const keys = keysJoinedOf(left, right, statement);
  const columns = [
    ...columnsLinkedAt("left", left, leftRow),
    ...columnsLinkedAt("right", right, rightRow),
    ...keys.columns,
  ];
  const linked = joined([sql`rightRow.${columnOf()} = leftRow.${columnOf(field)}`, ...keys.conditions], " AND ");
  return sql`
    SELECT ${joined(columns, ", ")}
    FROM ${statement.nameRows(left)} leftRow
    JOIN ${statement.nameRows(right)} rightRow ON ${linked}`;
}

export function sqlRowsReached(expression: ReachedRows, statement: Statement): Sql {
  const left = expression.left.expression;
  const { field } = expression.object.data;
  const leftRows = statement.nameRows(left);
  const links = statement.nameTable(linksOfObjectsTable);
  const columns = [
    ...columnsLinkedAt("left", left, leftRow),
    sql`reached.link AS ${columnOf("right")}`,
    ...statement.keysOf(left.groupsRead, leftRow),
  ];
  return sql`
    SELECT ${joined(columns, ", ")}
    FROM ${leftRows} leftRow
    JOIN (${expression.of === "rowsJoinedAtLinksOf" ? sql`SELECT object, link FROM ${links}` : sqlClosuresLinkedAt(leftRows, field, links)}) reached
      ON reached.object = leftRow.${columnOf(field)}`;
}

export function sqlRowsJoinedBySame(expression: RowsJoinedBySame, statement: Statement): Sql {
  const [left, right] = [expression.left.expression, expression.right.expression];
  const { same } = expression;
  const keys = keysJoinedOf(left, right, statement);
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
    ${verbatim(expression.of === "rowsLeftJoinedWhere" ? "LEFT JOIN" : "JOIN")} ${statement.nameRows(right)} rightRow
      ON ${joined([...holdingSame, ...keys.conditions], " AND ")}`;
}

// why: each object links to its kind, so a blob that holds no link in `links` is no object and has no closure.
const sqlClosuresLinkedAt = (rows: Sql, field: string, links: Sql): Sql => sql`
  WITH RECURSIVE closure (object, link) AS (
    SELECT linking.${columnOf(field)}, linking.${columnOf(field)} FROM ${rows} linking
      WHERE EXISTS (SELECT 1 FROM ${links} held WHERE held.object = linking.${columnOf(field)})
    UNION
    SELECT closure.object, held.link FROM closure JOIN ${links} held ON held.object = closure.link
  )
  SELECT object, link FROM closure`;
