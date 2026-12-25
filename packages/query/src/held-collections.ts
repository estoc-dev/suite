import { committedBlobSchema, committedRootSchema } from "./blob-rows.ts";
import { Blobs, type Objects, Rows } from "./collection.ts";
import { CommittedBlobs, CommittedRoots, HeldBlobs } from "./held-blobs.ts";

/**
 * - must: take a blob for what was committed to the store as a root only where it is among `roots`, as a blob
 *   may as well be an attachment or what a stranger sent.
 * - why: made in a module that the modules of the collections and of the kinds do not load, as those load each
 *   other, and a collection made at the top of one of them may come before the class it is of.
 */
export const heldBlobs: Blobs = new Blobs(new HeldBlobs());

/**
 * must: validate a blob against the schema expected before its fields are used, as the link under `schema` is
 * only what its bytes name, and anyone can send a bundle with any blob in it. Take it for what was committed
 * to the store as a root only where it is among `roots`.
 */
export const committedBlobs: Rows<typeof committedBlobSchema> = new Rows(new CommittedBlobs(), committedBlobSchema);

/**
 * must: validate an object against the schema expected before its fields are used, as its type is only
 * what its bytes name, and anyone can send a bundle with any object in it. Take it for what was committed to
 * the store as a root only where it is among `roots`.
 */
export const heldObjects: Objects = heldBlobs.objects();

export const committedRoots: Rows<typeof committedRootSchema> = new Rows(new CommittedRoots(), committedRootSchema);

/**
 * must: validate a root against the schema expected before its fields are used, as its type is only what
 * its bytes name.
 */
export const roots: Objects = committedRoots.blobsLinkedAt("root").objects();
