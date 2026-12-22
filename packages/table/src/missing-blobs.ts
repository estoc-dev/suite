import type { SchemaObject } from "@estoc/object";
import type { Rows } from "@estoc/query";
import { type Sql, sql, verbatim } from "@estoc/store/sqlite";
import type { ClosedCollection } from "./closed-collection.ts";
import { sqlBlobsOf } from "./object-functions.ts";

const rowsRead = verbatim("rowsRead");

export const sqlRowsAndMissingBlobs = (
  { rowSchema }: Rows<SchemaObject>,
  closedCollection: ClosedCollection,
): Sql => sql`
  WITH ${rowsRead} AS (${sqlBlobsOf(rowSchema, closedCollection.rows)})
  SELECT 1 AS isRow, link, bytes FROM ${rowsRead}
  UNION ALL
  SELECT 0 AS isRow, link, bytes FROM (${closedCollection.sqlMissingBlobs})
  WHERE link NOT IN (SELECT link FROM ${rowsRead})`;
