import { firstBlobs } from "@estoc/store";
import { type Sql, sql } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { placedBlobsTable } from "./filled-tables.ts";

export const sqlHeldBlobs = (blobCount: number): Sql =>
  sql`SELECT link AS ${columnOf("link")} FROM (${firstBlobs(blobCount)})`;

export const sqlPlacedBlobs = (blobCount: number): Sql =>
  sql`SELECT * FROM ${placedBlobsTable} WHERE place <= ${blobCount}`;
