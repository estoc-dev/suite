import { type Blobs, committedRoots, isRows } from "@estoc/query";
import { type Sql, sql } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { committedBlobsTable } from "./filled-tables.ts";
import { sqlLinked } from "./object-functions.ts";
import type { Statement } from "./statement.ts";

export const sqlHeldBlobs = ({ store, revisions: { after, upTo } }: Statement): Sql =>
  sql`SELECT link AS ${columnOf()} FROM (${store.blobsAtRevision(upTo)}) WHERE revision > ${after}`;

const sqlCommittedRoots = ({ store, revisions: { after, upTo } }: Statement): Sql => sql`
  SELECT link AS ${columnOf("root")}, revision AS ${columnOf("revision")}
  FROM (${store.rootsAtRevision(upTo)}) WHERE revision > ${after}`;

/** why: an input read as blobs or as objects is the same rows held as their links alone. */
export function sqlInput(collection: Blobs, statement: Statement): Sql {
  const rows = sqlLinked(committedRoots, sqlCommittedRoots(statement));
  return isRows(collection) ? rows : sql`SELECT ${columnOf()} FROM (${rows})`;
}

export function sqlCommittedBlobs(statement: Statement): Sql {
  const { after, upTo } = statement.revisions;
  const revision = columnOf("revision");
  return sql`
    SELECT * FROM ${statement.nameTable(committedBlobsTable)}
    WHERE ${revision} > ${after} AND ${revision} <= ${upTo}`;
}
