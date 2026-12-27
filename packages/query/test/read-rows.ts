import type { DataObject, SchemaObject } from "@estoc/object";
import type { RowQuery, SnapshotReads } from "../src/index.ts";

export async function readRows<S extends SchemaObject>(
  reads: Pick<SnapshotReads, "bind">,
  rows: RowQuery<S>,
): Promise<DataObject<S>[]> {
  return [...(await reads.bind(rows).readRoots())];
}
