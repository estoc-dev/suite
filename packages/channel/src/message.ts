import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  type Blob,
  ClosureSource,
  DataObject,
  type Link,
  type Reader,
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

async function readUnsharedBlobs(root: TaggedObject, sharedBlobs: SharedBlobs): Promise<Blob[]> {
  const blobs = new Map<Link<unknown>, Blob>([[root.link, root]]);
  const pendingObjects = [root];
  for (let object = pendingObjects.pop(); object !== undefined; object = pendingObjects.pop()) {
    for (const link of object.links) {
      if (blobs.has(link) || (await sharedBlobs.isKnownToHold(link))) continue;
      const blob = await object.readLinkedBlob(link);
      blobs.set(link, blob);
      if (blob instanceof TaggedObject) pendingObjects.push(blob);
    }
  }
  return [...blobs.values()];
}

export async function encodeMessage(object: TaggedObject, sharedBlobs: SharedBlobs): Promise<Uint8Array<ArrayBuffer>> {
  return encodeBundle(object.link, await readUnsharedBlobs(object, sharedBlobs));
}

export function decodeMessage<F extends SchemaObject>(
  message: Uint8Array,
  schema: F,
  sharedBlobs: Reader,
): DataObject<F> {
  const attachments = decodeBundle(message);
  const closureSource = new ClosureSource([attachments], [sharedBlobs]);
  return new DataObject(new TaggedObject(attachments.root, closureSource), schema);
}
