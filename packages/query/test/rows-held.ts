import { type DataObject, type DataOf, decodeBlob, encodeObject, Reference, type SchemaObject } from "@estoc/object";
import type { RecordStore } from "@estoc/record";
import { BlobsBackend } from "@estoc/store";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { heldBlobs, type OrderingField, type Queryable, QueryableSnapshot } from "../src/index.ts";

const encoder = new TextEncoder();
const [here, there] = [decodeBlob(encoder.encode("here")), decodeBlob(encoder.encode("there"))];

export const [toHere, toThere] = [Reference.fromBlob(here), Reference.fromBlob(there)];

export async function heldRowsInOrder<S extends SchemaObject, N extends keyof DataOf<S> & string>(
  queryableOn: (store: RecordStore) => Queryable,
  rowSchema: S,
  written: readonly NoInfer<DataOf<S>>[],
  ...by: readonly OrderingField<N>[]
): Promise<DataObject<S>[]> {
  const store = newRecordStore(new BlobsBackend(memoryDatabase()));
  const objects = written.map((data) => encodeObject(rowSchema, data));
  await wrappedStoreOf(store).commit({ roots: objects });
  return new QueryableSnapshot(queryableOn(store), await store.snapshot()).rowsInOrderOf(
    heldBlobs.rowsOf(rowSchema).orderedBy(...by),
  );
}
