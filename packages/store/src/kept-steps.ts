import { blobsOf, type EncodedObject, type Link, linkOf, type Value, type ValueMap } from "@estoc/object";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import { fieldValueOf } from "./field-value.ts";
import type { Mapping } from "./mapping.ts";
import { errorOf, failureOf, successOf } from "./result.ts";
import type { FieldValue, KeptRow, SqliteBackend } from "./sqlite-backend.ts";

const valuesByFieldOf = ({ schema, data }: EncodedObject): ReadonlyMap<string, FieldValue> =>
  new Map(Object.entries<Value>(data).map(([field, value]) => [field, fieldValueOf(schema, field, value)]));

const blobsByLinkOf = (objects: readonly EncodedObject[]): ReadonlyMap<Link<unknown>, Uint8Array> =>
  new Map(objects.flatMap(blobsOf).map((bytes) => [linkOf(bytes), bytes]));

/**
 * Has `mapping` read `blob`, and keeps what it gave.
 * - Where it throws, none of the rows it gave before are kept.
 * - An outcome with no rows is kept as any other: a blob with no outcome is taken as one the
 *   mapping has not read.
 * - What a row links to is in the closure of `blob`, so with the blobs of its schema kept beside
 *   it, its closure is read wherever that of `blob` is.
 */
export async function takeStep<F extends ValueMap>(
  backend: SqliteBackend,
  mapping: Mapping<F>,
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
    return backend.keep(mapping.definition.link, blob.link, { failure: failure.link }, blobsByLinkOf([failure]));
  }
  return backend.keep(mapping.definition.link, blob.link, { rows }, blobsByLinkOf(objects));
}
