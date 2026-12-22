import type { Blob, SchemaObject } from "@estoc/object";
import { blobsAtRevision } from "@estoc/store";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import type { ClosedRows } from "./closed-rows.ts";
import { sqlBlobsOf, sqlLinksHeldIn } from "./object-functions.ts";

const [rowsRead, blobsGiven, linksReached] = [verbatim("rowsRead"), verbatim("blobsGiven"), verbatim("linksReached")];

/** why: a blob that the snapshot holds and a schema are not missing, as what reads the rows has the closure of each. */
function sqlIsMissing(link: Sql, schemas: readonly Blob[], revision: number): Sql {
  const schemaLinks = schemas.map((schema) => sql`${schema.link}`);
  return sql`
    ${link} NOT IN (${joined(schemaLinks, ", ")})
    AND NOT EXISTS (SELECT 1 FROM (${blobsAtRevision(revision)}) put WHERE put.link = ${link})`;
}

export function sqlRowsTellingMissingLinks(
  rowSchema: SchemaObject,
  rows: Sql,
  schemas: readonly Blob[],
  revision: number,
): Sql {
  const linksOfRow = sqlLinksHeldIn(sql`(SELECT ${rowsRead}.link, ${rowsRead}.bytes)`);
  return sql`
    WITH ${rowsRead} AS MATERIALIZED (${sqlBlobsOf(rowSchema, rows)})
    SELECT link, bytes, EXISTS (
      SELECT 1 FROM (${linksOfRow}) held WHERE ${sqlIsMissing(verbatim("held.link"), schemas, revision)}
    ) AS isLinkMissing
    FROM ${rowsRead}`;
}

const sqlBlobsTogether = (blobs: readonly Sql[]): Sql =>
  blobs.length === 0 ? sql`SELECT NULL AS link, NULL AS bytes WHERE false` : joined(blobs, " UNION ALL ");

/** why: the blobs given are materialized, as SQLite may otherwise work them out anew at each step. */
export function sqlMissingBlobs(
  rowSchema: SchemaObject,
  { rows, blobs }: ClosedRows,
  schemas: readonly Blob[],
  revision: number,
): Sql {
  return sql`
    WITH RECURSIVE
      ${rowsRead} AS MATERIALIZED (${sqlBlobsOf(rowSchema, rows)}),
      ${blobsGiven} AS MATERIALIZED (${sqlBlobsTogether(blobs)}),
      ${linksReached} (link) AS (
        SELECT link FROM ${rowsRead}
        UNION
        SELECT held.link FROM ${linksReached} reached
        JOIN (${sqlLinksHeldIn(blobsGiven)}) held ON held.object = reached.link
        WHERE ${sqlIsMissing(verbatim("held.link"), schemas, revision)}
      )
    SELECT DISTINCT link, bytes FROM ${blobsGiven}
    WHERE link IN (SELECT link FROM ${linksReached}) AND link NOT IN (SELECT link FROM ${rowsRead})`;
}
