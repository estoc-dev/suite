import type { ClosureOf } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { linksOfObjectsTable } from "./filled-tables.ts";
import type { Statement } from "./statement.ts";

const member = verbatim("member");

/**
 * why: a member that is no object reaches nothing and is in its closure all the same, so the members are put
 * beside what they reach.
 */
export function sqlClosureOf({ collection }: ClosureOf, statement: Statement): Sql {
  const sqlClosures = statement.closedCollectionOf(collection).sqlClosures(statement.nameTable(linksOfObjectsTable));
  const members = statement.nameRows(collection);
  const keys = statement.keysOf(collection.query.groupsRead, member);
  return sql`
    SELECT ${joined([sql`member.${columnOf()}`, ...keys], ", ")} FROM ${members} member
    UNION
    SELECT ${joined([sql`reached.link AS ${columnOf()}`, ...keys], ", ")}
    FROM ${members} member
    JOIN (${sqlClosures}) reached ON reached.object = member.${columnOf()}`;
}
