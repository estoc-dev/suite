import { tryDecodeObject } from "@estoc/object";
import type { CollectionQuery } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { collectSchemas } from "./closed-collection.ts";
import { isGroupAmong } from "./collection-query.ts";
import { columnOf, columnsLinkedAt } from "./columns.ts";
import { linksOfObjectsTable } from "./filled-tables.ts";
import { sqlLinksHeldIn } from "./object-functions.ts";
import type { Statement } from "./statement.ts";

type JoinedRows = Extract<CollectionQuery, { readonly of: "rowsJoinedAt" }>;

type ReachedRows = Extract<CollectionQuery, { readonly of: "rowsJoinedAtLinksOf" | "rowsJoinedAtClosureOf" }>;

type RowsJoinedBySame = Extract<CollectionQuery, { readonly of: "rowsJoinedWhere" | "rowsLeftJoinedWhere" }>;

const [leftRow, rightRow] = [verbatim("leftRow"), verbatim("rightRow")];

interface KeysJoined {
  readonly columns: readonly Sql[];
  readonly conditions: readonly Sql[];
}

/** why: a row of one group is joined to those of the same group alone, where the two sides read the rows of one. */
function keysJoinedOf(left: CollectionQuery, right: CollectionQuery, statement: Statement): KeysJoined {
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

export function sqlRowsJoined(query: JoinedRows, statement: Statement): Sql {
  const { left, right, field } = query;
  const keys = keysJoinedOf(left.query, right.query, statement);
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

export function sqlRowsReached(query: ReachedRows, statement: Statement): Sql {
  const { left, field } = query;
  const leftRows = statement.nameRows(left);
  const links = verbatim("links");
  const columns = [
    ...columnsLinkedAt("left", left, leftRow),
    sql`reached.link AS ${columnOf("right")}`,
    ...statement.keysOf(left.query.groupsRead, leftRow),
  ];
  return sql`
    WITH ${links} (object, link) AS (${sqlLinksReadBy(query, statement)})
    SELECT ${joined(columns, ", ")}
    FROM ${leftRows} leftRow
    JOIN (${query.of === "rowsJoinedAtLinksOf" ? sql`SELECT object, link FROM ${links}` : sqlClosuresLinkedAt(leftRows, field, links)}) reached
      ON reached.object = leftRow.${columnOf(field)}`;
}

export function sqlRowsJoinedBySame(query: RowsJoinedBySame, statement: Statement): Sql {
  const { left, right, same } = query;
  const keys = keysJoinedOf(left.query, right.query, statement);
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
    ${verbatim(query.of === "rowsLeftJoinedWhere" ? "LEFT JOIN" : "JOIN")} ${statement.nameRows(right)} rightRow
      ON ${joined([...holdingSame, ...keys.conditions], " AND ")}`;
}

function sqlLinksReadBy({ left, field }: ReachedRows, statement: Statement): Sql {
  const linksOfSchemas = collectSchemas(left).flatMap((schema) =>
    (tryDecodeObject(schema)?.links ?? []).map((link) => sql`(${schema.link}, ${link})`),
  );
  const linksOfBlobs = statement.blobsClosingLinksAt(left, field).map((blobs) => sqlLinksHeldIn(sql`(${blobs})`));
  return joined(
    [
      sql`SELECT object, link FROM ${statement.nameTable(linksOfObjectsTable)}`,
      sql`VALUES ${joined(linksOfSchemas, ", ")}`,
      ...linksOfBlobs,
    ],
    " UNION ",
  );
}

// why: the links of each object hold its type, so a blob that holds no link in `links` is no object and has no closure.
const sqlClosuresLinkedAt = (rows: Sql, field: string, links: Sql): Sql => sql`
  WITH RECURSIVE closure (object, link) AS (
    SELECT linking.${columnOf(field)}, linking.${columnOf(field)} FROM ${rows} linking
      WHERE EXISTS (SELECT 1 FROM ${links} held WHERE held.object = linking.${columnOf(field)})
    UNION
    SELECT closure.object, held.link FROM closure JOIN ${links} held ON held.object = closure.link
  )
  SELECT object, link FROM closure`;
