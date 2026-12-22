import type { Blob, SchemaObject } from "@estoc/object";
import { blobsAtRevision } from "@estoc/store";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import type { ClosedRows } from "./closed-rows.ts";
import { sqlBlobsOf, sqlLinksHeldIn } from "./object-functions.ts";

const [rowsRead, blobsGiven, linksReached] = [verbatim("rowsRead"), verbatim("blobsGiven"), verbatim("linksReached")];

const sqlBlobsTogether = (blobs: ReadonlySet<Sql>): Sql =>
  blobs.size === 0 ? sql`SELECT NULL AS link, NULL AS bytes WHERE false` : joined([...blobs], " UNION ALL ");

/**
 * - why: a step stops at a blob that the snapshot holds and at a schema, as what reads the rows has the closure of each.
 * - why: the blobs given are materialized, as SQLite may otherwise work them out anew at each step.
 */
export function sqlRowsAndMissingBlobs(
  rowSchema: SchemaObject,
  { rows, blobs }: ClosedRows,
  schemas: readonly Blob[],
  revision: number,
): Sql {
  const schemaLinks = schemas.map(({ link }) => sql`${link}`);
  return sql`
    WITH RECURSIVE
      ${rowsRead} AS MATERIALIZED (${sqlBlobsOf(rowSchema, rows)}),
      ${blobsGiven} AS MATERIALIZED (${sqlBlobsTogether(blobs)}),
      ${linksReached} (link) AS (
        SELECT link FROM ${rowsRead}
        UNION
        SELECT held.link FROM ${linksReached} reached
        JOIN (${sqlLinksHeldIn(blobsGiven)}) held ON held.object = reached.link
        WHERE held.link NOT IN (${joined(schemaLinks, ", ")})
          AND NOT EXISTS (SELECT 1 FROM (${blobsAtRevision(revision)}) put WHERE put.link = held.link)
      )
    SELECT 1 AS isRow, link, bytes FROM ${rowsRead}
    UNION ALL
    SELECT 0, link, bytes FROM (
      SELECT DISTINCT link, bytes FROM ${blobsGiven}
      WHERE link IN (SELECT link FROM ${linksReached}) AND link NOT IN (SELECT link FROM ${rowsRead})
    )`;
}
