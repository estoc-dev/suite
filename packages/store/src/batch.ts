import { AbsentLinkedBlob, type Blob, type Link, readReachedBlobs, type TaggedObject } from "@estoc/object";

export interface Batch {
  readonly roots: Iterable<TaggedObject>;
}

export class RefusedBatch extends Error {
  override readonly name = "RefusedBatch";
}

type HeldLinks = (link: Link<unknown>) => boolean | Promise<boolean>;

/**
 * why: a link that is held is not read of the object that links to it, since what holds a link holds the
 * closure of the object there.
 */
async function readUnheldBlobsOf(root: TaggedObject, isHeld: HeldLinks): Promise<Blob[]> {
  if (await isHeld(root.link)) return [];
  return readReachedBlobs(root, isHeld).catch((cause: unknown) => {
    if (!(cause instanceof AbsentLinkedBlob)) throw cause;
    throw new RefusedBatch(
      `${cause.linkingObject} links to ${cause.link}, which it does not read and the store does not hold`,
      { cause },
    );
  });
}

/**
 * why: the roots share no set of blobs reached, so that each gives what is unheld of its own closure, and a
 * root that cannot is not passed for a blob that another root gives.
 */
export async function readUnheldBlobs(roots: Iterable<TaggedObject>, isHeld: HeldLinks): Promise<Blob[]> {
  const unheldBlobs = new Map<Link<unknown>, Blob>();
  for (const root of roots) for (const blob of await readUnheldBlobsOf(root, isHeld)) unheldBlobs.set(blob.link, blob);
  return [...unheldBlobs.values()];
}
