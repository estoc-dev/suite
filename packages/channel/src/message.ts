import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { type Blob, blobAt, DataObject, type Link, type Reader, type SchemaObject, TaggedObject } from "@estoc/object";

/**
 * - must: the other end reads what `get` gives here as well, and the closure of an object given, with no message
 *   that attaches them.
 * - must: `isHeldByOtherEnd` is true only of the link of a blob that `get` gives.
 */
export interface SharedBlobs extends Reader {
  isHeldByOtherEnd(link: Link<unknown>): boolean;
}

export const noSharedBlobs: SharedBlobs = { get: () => undefined, isHeldByOtherEnd: () => false };

async function readUnsharedBlobs(root: TaggedObject, sharedBlobs: SharedBlobs): Promise<Blob[]> {
  const blobs = new Map<Link<unknown>, Blob>([[root.link, root]]);
  const pendingObjects = [root];
  for (let object = pendingObjects.pop(); object !== undefined; object = pendingObjects.pop()) {
    for (const link of object.links) {
      if (blobs.has(link) || sharedBlobs.isHeldByOtherEnd(link)) continue;
      if (!object.hasInHand(link) && (await blobAt(sharedBlobs, link)) !== undefined) continue;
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
  const blobs: Reader = {
    get: (link) => attachments.get(link) ?? sharedBlobs.get(link),
    hasInHand: (link) => attachments.get(link) !== undefined,
  };
  return new DataObject(new TaggedObject(attachments.root, blobs), schema);
}
