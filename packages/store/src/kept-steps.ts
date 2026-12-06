import { blobsOf, type EncodedObject, type Link, linkOf, type Value, type ValueMap } from "@estoc/object";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import { fieldValueOf } from "./field-value.ts";
import type { BoundMapping } from "./mapping.ts";
import { errorOf, failureOf, successOf } from "./result.ts";
import type { FieldValue, KeptRow, TakenStep } from "./sqlite-backend.ts";

const valuesByFieldOf = ({ schema, data }: EncodedObject): ReadonlyMap<string, FieldValue> =>
  new Map(Object.entries<Value>(data).map(([field, value]) => [field, fieldValueOf(schema, field, value)]));

export const blobsByLinkOf = (objects: readonly EncodedObject[]): ReadonlyMap<Link<unknown>, Uint8Array> =>
  new Map(objects.flatMap(blobsOf).map((bytes) => [linkOf(bytes), bytes]));

/**
 * - why: an outcome with no rows is kept as any other, since a blob with no outcome is taken as one
 *   the mapping has not read.
 * - why: the blobs of the schema of each row are kept beside it, and what its fields link to is in
 *   the closure of `blob`, so its closure is read wherever that of `blob` is.
 */
export async function takenStepOf<F extends ValueMap>(
  mapping: BoundMapping<F>,
  blob: BlobWithClosure,
): Promise<TakenStep> {
  const rows: KeptRow[] = [];
  const objects: EncodedObject[] = [];
  try {
    for await (const row of mapping.rowsOf(blob)) {
      const success = successOf(blob.link, row.link);
      rows.push({ row: row.link, success: success.link, valuesByField: valuesByFieldOf(row) });
      objects.push(row, success);
    }
  } catch (thrown) {
    const failure = failureOf(blob.link, errorOf(thrown));
    return { input: blob.link, outcome: { failure: failure.link }, objects: blobsByLinkOf([failure]) };
  }
  return { input: blob.link, outcome: { rows }, objects: blobsByLinkOf(objects) };
}
