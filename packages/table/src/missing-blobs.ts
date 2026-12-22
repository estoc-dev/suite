import type { Blob, SchemaObject } from "@estoc/object";
import { type Blobs, isRows, type Rows } from "@estoc/query";
import { blobsAtRevision } from "@estoc/store";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { type ClosedRows, collectSchemas } from "./closed-rows.ts";
import { columnOf } from "./columns.ts";
import { sqlBlobsOf, sqlLinksHeldIn } from "./object-functions.ts";

const [rowsRead, linksReached] = [verbatim("rowsRead"), verbatim("linksReached")];

/** why: a blob that the snapshot holds and a schema are not missing, as what reads the rows has the closure of each. */
function sqlIsMissing(link: Sql, schemas: readonly Blob[], revision: number): Sql {
  const schemaLinks = schemas.map((schema) => sql`${schema.link}`);
  return sql`
    ${link} NOT IN (${joined(schemaLinks, ", ")})
    AND NOT EXISTS (SELECT 1 FROM (${blobsAtRevision(revision)}) put WHERE put.link = ${link})`;
}

/** why: each of `blobs` is read apart, so that SQLite writes to bytes the rows at the links reached alone. */
export function sqlMissingBlobs(collection: Blobs, { rows, blobs }: ClosedRows, revision: number): Sql {
  const schemas = collectSchemas(collection);
  const blobsLinking = isRows(collection) ? [sqlBlobsOf(collection.rowSchema, rows), ...blobs] : blobs;
  const sqlLinksOfReached = blobsLinking.map(
    (each) => sql`
      SELECT held.link FROM ${linksReached} reached
      JOIN (${sqlLinksHeldIn(sql`(${each})`)}) held ON held.object = reached.link
      WHERE ${sqlIsMissing(verbatim("held.link"), schemas, revision)}`,
  );
  const sqlBlobsReached = blobs.map(
    (each) => sql`SELECT link, bytes FROM (${each}) WHERE link IN (SELECT link FROM ${linksReached})`,
  );
  return sql`
    WITH RECURSIVE ${linksReached} (link) AS (
      ${joined([sql`SELECT ${columnOf()} FROM (${rows})`, ...sqlLinksOfReached], " UNION ")}
    )
    ${joined([sql`SELECT NULL AS link, NULL AS bytes WHERE false`, ...sqlBlobsReached], " UNION ")}`;
}

export const sqlRowsAndMissingBlobs = (
  collection: Rows<SchemaObject>,
  closedRows: ClosedRows,
  revision: number,
): Sql => sql`
  WITH ${rowsRead} AS (${sqlBlobsOf(collection.rowSchema, closedRows.rows)})
  SELECT 1 AS isRow, link, bytes FROM ${rowsRead}
  UNION ALL
  SELECT 0 AS isRow, link, bytes FROM (${sqlMissingBlobs(collection, closedRows, revision)})
  WHERE link NOT IN (SELECT link FROM ${rowsRead})`;
