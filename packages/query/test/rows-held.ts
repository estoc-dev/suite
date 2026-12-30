import {
  type DataObject,
  type DataOf,
  type DataWithTargetsOf,
  decodeBlob,
  encodeObject,
  type SchemaObject,
} from "@estoc/object";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { memoryDatabase } from "../../store/test/databases.ts";
import { heldBlobs, type OrderingField, type Queryable, QueryableSnapshot } from "../src/index.ts";

const encoder = new TextEncoder();
export const [here, there] = [decodeBlob(encoder.encode("here")), decodeBlob(encoder.encode("there"))];

export async function heldRowsInOrder<S extends SchemaObject, N extends keyof DataOf<S> & string>(
  queryableOn: (store: SqliteStore) => Queryable,
  rowSchema: S,
  written: readonly NoInfer<DataWithTargetsOf<S>>[],
  ...by: readonly OrderingField<N>[]
): Promise<DataObject<S>[]> {
  const store = new Store(new BlobsBackend(memoryDatabase()));
  const objects = written.map((data) => encodeObject(rowSchema, data));
  await store.commit({ roots: objects, at: 0 });
  return new QueryableSnapshot(queryableOn(store), await store.readHead()).rowsInOrderOf(
    heldBlobs.rowsOf(rowSchema).orderedBy(...by),
  );
}
