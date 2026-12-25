import { type Blob, DecodedObject } from "@estoc/object";
import { recordSchema } from "@estoc/query";
import { secretSchema } from "@estoc/schema";

/**
 * - must: pass blobs through this where they leave for another party. What sends an object sends its
 *   closure, so an object that links to a key, or to an object that does, would carry the key out,
 *   and a store gives a Secret like any blob.
 * - why: what receives a bundle refuses one whose root reaches a Record that its store does not hold, and the
 *   sender cannot tell which Records the other party holds, so every Record is refused here, where the
 *   sender sees it.
 */
export function* sendableBlobs<B extends Blob>(blobs: Iterable<B>): Generator<B> {
  for (const blob of blobs) {
    const type = blob instanceof DecodedObject ? blob.type : undefined;
    if (type === secretSchema.link) throw new Error(`${blob.link} is a Secret, which is not sent`);
    if (type === recordSchema.link) throw new Error(`${blob.link} is a Record, which is not sent`);
    yield blob;
  }
}
