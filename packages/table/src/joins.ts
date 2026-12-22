import { tryDecodeObject } from "@estoc/object";
import type { CollectionQuery } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { collectSchemas } from "./closed-rows.ts";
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
  const linkFollowed = sql`leftRow.${columnOf(field)}`;
  const [joining, linkReached] =
    query.of === "rowsJoinedAtLinksOf"
      ? [sqlFollowing(linkFollowed, statement), linkHeld]
      : [
          sql`JOIN (${sqlClosuresLinkedAt(query, statement)}) closure ON closure.object = ${linkFollowed}`,
          verbatim("closure.link"),
        ];
  const columns = [
    ...columnsLinkedAt("left", left, leftRow),
    sql`${linkReached} AS ${columnOf("right")}`,
    ...statement.keysOf(left.query.groupsRead, leftRow),
  ];
  return sql`
    WITH linksOfOthers (object, link) AS (${sqlLinksOfOthers(query, statement)})
    SELECT ${joined(columns, ", ")}
    FROM ${statement.nameRows(left)} leftRow
    ${joining}`;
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

function sqlLinksOfOthers({ left, field }: ReachedRows, statement: Statement): Sql {
  const linksOfSchemas = collectSchemas(left).flatMap((schema) =>
    (tryDecodeObject(schema)?.links ?? []).map((link) => sql`(${schema.link}, ${link})`),
  );
  const linksOfBlobs = statement.blobsClosingLinksAt(left, field).map((blobs) => sqlLinksHeldIn(sql`(${blobs})`));
  return joined([sql`VALUES ${joined(linksOfSchemas, ", ")}`, ...linksOfBlobs], " UNION ");
}

const linkHeld = sql`coalesce(held.link, heldOfOthers.link)`;

/**
 * - why: an object holds the same links wherever it is read, so they are read of the others only where it is not held.
 * - why: not a union of what each gives, since what is followed would be named in both, and SQLite copies what is
 *   named into each place that reads it, and refuses too many copies.
 */
const sqlFollowing = (link: Sql, statement: Statement): Sql => sql`
  LEFT JOIN ${statement.nameTable(linksOfObjectsTable)} held ON held.object = ${link}
  LEFT JOIN linksOfOthers heldOfOthers ON held.object IS NULL AND heldOfOthers.object = ${link}
  WHERE ${linkHeld} IS NOT NULL`;

function sqlClosuresLinkedAt({ left, field }: ReachedRows, statement: Statement): Sql {
  const linkFollowed = sql`linking.${columnOf(field)}`;
  // why: the links of each object hold its type, so a blob that holds no link is no object and has no closure.
  return sql`
    WITH RECURSIVE closure (object, link) AS (
      SELECT ${linkFollowed}, ${linkFollowed} FROM ${statement.nameRows(left)} linking
      ${sqlFollowing(linkFollowed, statement)}
      UNION
      SELECT closure.object, ${linkHeld} FROM closure
      ${sqlFollowing(verbatim("closure.link"), statement)}
    )
    SELECT object, link FROM closure`;
}
