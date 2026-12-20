import { Blob, type DataObject, type DataOf, encodeObject, LinkValue, type SchemaObject } from "@estoc/object";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { memoryDatabase } from "../../store/test/databases.ts";
import { heldBlobs, type OrderingField, type Queryable, rowsInOrderOf } from "../src/index.ts";

const encoder = new TextEncoder();
const [here, there] = [new Blob(encoder.encode("here")), new Blob(encoder.encode("there"))];

export const [toHere, toThere] = [new LinkValue(here.link), new LinkValue(there.link)];

export async function heldRowsInOrder<S extends SchemaObject, N extends keyof DataOf<S> & string>(
  queryableOn: (store: SqliteStore) => Queryable,
  rowSchema: S,
  written: readonly NoInfer<DataOf<S>>[],
  ...by: readonly OrderingField<N>[]
): Promise<DataObject<S>[]> {
  const store = new Store(new BlobsBackend(memoryDatabase()));
  const objects = written.map((data) => encodeObject(rowSchema, data));
  await store.commit({
    roots: objects.map(({ link }) => link),
    blobs: [...objects, here, there, ...rowSchema.blobs],
  });
  return rowsInOrderOf(
    queryableOn(store).readsAt(await store.snapshot()),
    heldBlobs.rowsOf(rowSchema).orderedBy(...by),
  );
}
