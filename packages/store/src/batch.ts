import { type Blob, type Link, readReachedBlobs, type TaggedObject } from "@estoc/object";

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
  return (await isHeld(root.link)) ? [] : readReachedBlobs(root, isHeld);
}

export async function readUnheldBlobs(roots: Iterable<TaggedObject>, isHeld: HeldLinks): Promise<Blob[]> {
  const unheldBlobs = new Map<Link<unknown>, Blob>();
  for (const root of roots) for (const blob of await readUnheldBlobsOf(root, isHeld)) unheldBlobs.set(blob.link, blob);
  return [...unheldBlobs.values()];
}
