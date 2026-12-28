import { type Blob, DecodedObject } from "@estoc/object";
import { secretSchema } from "@estoc/schema";

/**
 * must: pass every blob of a closure through this before it is handed to another party, since a store
 * gives a Secret like any other blob.
 */
export function* sendableBlobs<B extends Blob>(blobs: Iterable<B>): Generator<B> {
  for (const blob of blobs) {
    if (blob instanceof DecodedObject && blob.type === secretSchema.link)
      throw new Error(`${blob.link} is a Secret, which is not sent`);
    yield blob;
  }
}
