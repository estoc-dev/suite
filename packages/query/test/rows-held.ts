import { Blob, type DataObject, encodeObject, LinkValue, type SchemaObject, type ValueMap } from "@estoc/object";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { memoryDatabase } from "../../store/test/databases.ts";
import { heldBlobs, type OrderingField, type Queryable, rowsInOrderOf } from "../src/index.ts";

const blobOfText = (text: string) => new Blob(new TextEncoder().encode(text));
const [here, there] = [blobOfText("here"), blobOfText("there")];

export const [toHere, toThere] = [new LinkValue(here.link), new LinkValue(there.link)];

export async function heldRowsInOrder<F extends ValueMap, N extends keyof F & string>(
  queryableOn: (store: SqliteStore) => Queryable,
  rowSchema: SchemaObject<F>,
  written: readonly NoInfer<F>[],
  ...by: readonly OrderingField<N>[]
): Promise<DataObject<F>[]> {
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
