import type { DataObject, SchemaObject } from "@estoc/object";
import type { RowQuery, SnapshotReads } from "../src/index.ts";

export async function readRows<S extends SchemaObject>(
  reads: Pick<SnapshotReads, "rowsOf">,
  rows: RowQuery<S>,
): Promise<DataObject<S>[]> {
  const { members } = await (await reads.rowsOf(rows)).readRoots();
  return [...members.values()];
}
