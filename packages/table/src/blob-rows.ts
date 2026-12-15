import { blobsAtRevision } from "@estoc/store";
import { type Sql, sql } from "@estoc/store/sqlite";
import { columnOf } from "./columns.ts";
import { placedBlobsTable } from "./filled-tables.ts";
import type { Statement } from "./statement.ts";

export const sqlHeldBlobs = ({ revision }: Statement): Sql =>
  sql`SELECT link AS ${columnOf()} FROM (${blobsAtRevision(revision)})`;

export const sqlPlacedBlobs = (statement: Statement): Sql =>
  sql`SELECT * FROM ${statement.nameTable(placedBlobsTable)} WHERE revision <= ${statement.revision}`;
