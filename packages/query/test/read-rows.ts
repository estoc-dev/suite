import type { DataObject, SchemaObject } from "@estoc/object";
import type { Rows, SnapshotReads } from "../src/index.ts";

export async function readRows<S extends SchemaObject>(
  reads: Pick<SnapshotReads, "rowsOf">,
  rows: Rows<S>,
): Promise<DataObject<S>[]> {
  const { members } = await (await reads.rowsOf(rows)).readRoots();
  return [...members.values()];
}
