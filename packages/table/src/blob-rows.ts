import { blobsAtRevision, rootsAtRevision } from "@estoc/store";
import { type Sql, sql } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { committedBlobsTable } from "./filled-tables.ts";
import type { Statement } from "./statement.ts";

export const sqlHeldBlobs = ({ revisions: { after, upTo } }: Statement): Sql =>
  sql`SELECT link AS ${columnOf()} FROM (${blobsAtRevision(upTo)}) WHERE revision > ${after}`;

export const sqlCommittedRoots = ({ revisions: { after, upTo } }: Statement): Sql => sql`
  SELECT link AS ${columnOf("root")}, revision AS ${columnOf("revision")}
  FROM (${rootsAtRevision(upTo)}) WHERE revision > ${after}`;

export function sqlCommittedBlobs(statement: Statement): Sql {
  const { after, upTo } = statement.revisions;
  const revision = columnOf("revision");
  return sql`
    SELECT * FROM ${statement.nameTable(committedBlobsTable)}
    WHERE ${revision} > ${after} AND ${revision} <= ${upTo}`;
}
