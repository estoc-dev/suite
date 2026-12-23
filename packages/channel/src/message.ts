import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  DataObject,
  joinedReader,
  type Link,
  type Reader,
  readReachedBlobs,
  type SchemaObject,
  TaggedObject,
} from "@estoc/object";

/**
 * - must: `isKnownToHold` is true of a link only where the other end reads the blob there, and the closure of an
 *   object there, of what it holds, with no message that attaches them.
 * - must: `get` gives the blobs that the other end leaves out of its messages as this end holds them.
 */
export interface SharedBlobs extends Reader {
  isKnownToHold(link: Link<unknown>): boolean | Promise<boolean>;
}

export const noSharedBlobs: SharedBlobs = { get: async () => undefined, isKnownToHold: () => false };

export async function encodeMessage(object: TaggedObject, sharedBlobs: SharedBlobs): Promise<Uint8Array<ArrayBuffer>> {
  const unsharedBlobs = await readReachedBlobs(object, async (source, link) =>
    (await sharedBlobs.isKnownToHold(link)) ? undefined : source.readLinkedBlob(link),
  );
  return encodeBundle(object.link, unsharedBlobs);
}

export function decodeMessage<F extends SchemaObject>(
  message: Uint8Array,
  schema: F,
  sharedBlobs: Reader,
): DataObject<F> {
  const attachments = decodeBundle(message);
  return new DataObject(new TaggedObject(attachments.root, joinedReader(attachments, sharedBlobs)), schema);
}
