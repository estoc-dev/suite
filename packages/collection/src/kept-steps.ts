import { blobsOf, type EncodedObject, type Link, linkOf, type Value, type ValueMap } from "@estoc/object";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import { type FieldValue, fieldValueOf } from "./field-value.ts";
import type { BoundMapping } from "./mapping.ts";
import type { KeptRow, OutcomesBackend } from "./outcomes-backend.ts";
import { errorOf, failureOf, successOf } from "./result.ts";

export const valuesByFieldOf = ({ schema, data }: EncodedObject): ReadonlyMap<string, FieldValue> =>
  new Map(Object.entries<Value>(data).map(([field, value]) => [field, fieldValueOf(schema, field, value)]));

export const blobsByLinkOf = (objects: readonly EncodedObject[]): ReadonlyMap<Link<unknown>, Uint8Array> =>
  new Map(objects.flatMap(blobsOf).map((bytes) => [linkOf(bytes), bytes]));

/**
 * - why: an outcome with no rows is kept as any other, since a blob with no outcome is taken as one
 *   the mapping has not read.
 * - why: the blobs of the schema of each row are kept beside it, and what its fields link to is in
 *   the closure of `blob`, so its closure is read wherever that of `blob` is.
 */
export async function takeStep<F extends ValueMap>(
  backend: OutcomesBackend,
  definition: Link<unknown>,
  mapping: BoundMapping<F>,
  blob: BlobWithClosure,
): Promise<void> {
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
    return backend.keep(definition, blob.link, { failure: failure.link }, blobsByLinkOf([failure]));
  }
  return backend.keep(definition, blob.link, { rows }, blobsByLinkOf(objects));
}
