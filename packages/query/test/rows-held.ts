import { type EncodedObject, encodeObject, type FieldSchema, LinkValue, linkOf, type ValueMap } from "@estoc/object";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { memoryDatabase } from "../../store/test/databases.ts";
import { heldBlobs, type OrderingField, type Queryable, rowsInOrderOf } from "../src/index.ts";

const [here, there] = ["here", "there"].map((text) => new TextEncoder().encode(text)) as [Uint8Array, Uint8Array];

export const [toHere, toThere] = [new LinkValue(linkOf(here)), new LinkValue(linkOf(there))];

export async function heldRowsInOrder<F extends ValueMap, N extends keyof F & string>(
  queryableOn: (store: SqliteStore) => Queryable,
  rowSchema: FieldSchema<F>,
  written: readonly NoInfer<F>[],
  ...by: readonly OrderingField<N>[]
): Promise<EncodedObject<F>[]> {
  const store = new Store(new BlobsBackend(memoryDatabase()));
  const objects = written.map((data) => encodeObject(rowSchema, data));
  await store.commit({
    roots: objects.map(({ link }) => link),
    blobs: [...objects.map(({ bytes }) => bytes), here, there, ...rowSchema.blobs],
  });
  return rowsInOrderOf(
    queryableOn(store).readsAt(await store.snapshot()),
    heldBlobs.rowsOf(rowSchema).orderedBy(...by),
  );
}
