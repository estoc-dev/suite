import { type Blob, type Link, schemaRoot } from "@estoc/object";
import { type Blobs, type Grouping, isGrouping, isRows } from "@estoc/query";
import type { Sql } from "@estoc/store/sqlite";

/**
 * - must: `rows` selects the rows, and each of `blobs` selects the link and the bytes of objects.
 * - must: `blobs` give each blob in the closure of a row beside the row, and each member that is told as a blob and
 *   not as a row, save those that the snapshot read holds and the schemas collected of the rows. They may give others.
 */
export interface ClosedRows {
  readonly rows: Sql;
  readonly blobs: readonly Sql[];
}

export function collectSchemas(rows: Blobs): Blob[] {
  const schemas = new Map<Link<unknown>, Blob>([[schemaRoot.link, schemaRoot]]);
  const visited = new Set<Link<unknown>>();
  const visit = (each: Blobs | Grouping) => {
    const { object, dependencies } = each.query;
    if (visited.has(object.link)) return;
    visited.add(object.link);
    if (!isGrouping(each) && isRows(each)) schemas.set(each.rowSchema.link, each.rowSchema);
    dependencies.forEach(visit);
  };
  visit(rows);
  return [...schemas.values()];
}
