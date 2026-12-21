import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  AbsentBlob,
  type Blob,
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

export const noSharedBlobs: SharedBlobs = { get: () => undefined, isKnownToHold: () => false };

async function linkedBlobAt(object: TaggedObject, link: Link<unknown>): Promise<Blob | undefined> {
  try {
    return await object.readLinkedBlob(link);
  } catch (error) {
    if (error instanceof AbsentBlob) return undefined;
    throw error;
  }
}

/**
 * why: a link that the object holds no blob for, as one written of a link alone, is left to the other end,
 * which reads it of what it holds.
 */
async function readUnsharedBlobs(root: TaggedObject, sharedBlobs: SharedBlobs): Promise<Blob[]> {
  const blobs = new Map<Link<unknown>, Blob>([[root.link, root]]);
  const pendingObjects = [root];
  for (let object = pendingObjects.pop(); object !== undefined; object = pendingObjects.pop()) {
    for (const link of object.links) {
      if (blobs.has(link) || (await sharedBlobs.isKnownToHold(link))) continue;
      const blob = await linkedBlobAt(object, link);
      if (blob === undefined) continue;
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
  const blobs: Reader = { get: (link) => attachments.get(link) ?? sharedBlobs.get(link) };
  return new DataObject(new TaggedObject(attachments.root, blobs), schema);
}
