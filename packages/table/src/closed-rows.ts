import { type Blob, type Link, type SchemaObject, schemaRoot } from "@estoc/object";
import { type Blobs, type Grouping, isGrouping, isRows, type Rows } from "@estoc/query";
import type { Sql } from "@estoc/store/sqlite";

/**
 * must: `rows` selects the rows, and each of `blobs` selects the link and the bytes of objects. Each blob in the closure
 * of a row, the row among them, is given by one of `blobs`, is held by the snapshot read or is among the schemas
 * collected of the rows. `blobs` may give others as well.
 */
export interface ClosedRows {
  readonly rows: Sql;
  readonly blobs: ReadonlySet<Sql>;
}

export function collectSchemas(rows: Rows<SchemaObject>): Blob[] {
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
