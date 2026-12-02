import { linkOf, namedSchemaOf } from "@estoc/object";
import { secretSchema } from "@estoc/schema";
import { recordSchema } from "./record.ts";

/**
 * - must: pass blobs through this where they leave for another party. What sends an object sends its
 *   closure, so an object that links to a key, or to an object that does, would carry the key out,
 *   and a store gives a Secret like any blob.
 * - why: the store of the other party refuses a bundle with a Record in it, so one is refused here,
 *   where the sender sees it.
 */
export function* sendableBlobs<Blob extends Uint8Array>(blobs: Iterable<Blob>): Generator<Blob> {
  for (const bytes of blobs) {
    const namedSchema = namedSchemaOf(bytes);
    if (namedSchema === secretSchema.link) throw new Error(`${linkOf(bytes)} is a Secret, which is not sent`);
    if (namedSchema === recordSchema.link) throw new Error(`${linkOf(bytes)} is a Record, which is not sent`);
    yield bytes;
  }
}
