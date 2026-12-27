import type { DataObject, SchemaObject } from "@estoc/object";
import type { InputReads, RowQuery } from "../src/index.ts";

export async function readRows<S extends SchemaObject>(reads: InputReads, rows: RowQuery<S>): Promise<DataObject<S>[]> {
  return [...(await reads.bind(rows).readRoots())];
}
