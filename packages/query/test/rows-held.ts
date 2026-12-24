import { type DataObject, type DataOf, encodeObject, PlainBlob, Reference, type SchemaObject } from "@estoc/object";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { memoryDatabase } from "../../store/test/databases.ts";
import { heldBlobs, type OrderingField, type Queryable, QueryableSnapshot } from "../src/index.ts";

const encoder = new TextEncoder();
const [here, there] = [new PlainBlob(encoder.encode("here")), new PlainBlob(encoder.encode("there"))];

export const [toHere, toThere] = [Reference.fromBlob(here), Reference.fromBlob(there)];

export async function heldRowsInOrder<S extends SchemaObject, N extends keyof DataOf<S> & string>(
  queryableOn: (store: SqliteStore) => Queryable,
  rowSchema: S,
  written: readonly NoInfer<DataOf<S>>[],
  ...by: readonly OrderingField<N>[]
): Promise<DataObject<S>[]> {
  const store = new Store(new BlobsBackend(memoryDatabase()));
  const objects = written.map((data) => encodeObject(rowSchema, data));
  await store.commit({ roots: objects });
  return new QueryableSnapshot(queryableOn(store), await store.snapshot()).rowsInOrderOf(
    heldBlobs.rowsOf(rowSchema).orderedBy(...by),
  );
}
