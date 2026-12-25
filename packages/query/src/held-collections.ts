import { recordSchema } from "@estoc/store";
import { committedBlobSchema, committedRootSchema } from "./blob-rows.ts";
import { Blobs, type Objects, Rows } from "./collection.ts";
import { CommittedBlobs, CommittedRoots, HeldBlobs } from "./held-blobs.ts";

/**
 * - must: take a blob for a statement of the store only where a Record among its roots links to it, as a
 *   blob may as well be an attachment or what a stranger sent.
 * - why: made in a module that the modules of the collections and of the kinds do not load, as those load each
 *   other, and a collection made at the top of one of them may come before the class it is of.
 */
export const heldBlobs: Blobs = new Blobs(new HeldBlobs());

/**
 * must: validate a blob against the schema expected before its fields are used, as the link under `schema` is
 * only what its bytes name, and anyone can send a bundle with any blob in it. Look for a Record among the
 * roots that links to it before it is taken for a statement of the store.
 */
export const committedBlobs: Rows<typeof committedBlobSchema> = new Rows(new CommittedBlobs(), committedBlobSchema);

/**
 * must: validate an object against the schema expected before its fields are used, as its type is only
 * what its bytes name, and anyone can send a bundle with any object in it. Look for a Record among the roots
 * that links to it before it is taken for a statement of the store.
 */
export const heldObjects: Objects = heldBlobs.objects();

export const committedRoots: Rows<typeof committedRootSchema> = new Rows(new CommittedRoots(), committedRootSchema);

/**
 * must: validate a root against the schema expected before its fields are used, as its type is only what
 * its bytes name, and a root may be the object that a bundle anyone sent is of. Look for a Record among the
 * roots that links to it before it is taken for a statement of the store.
 */
export const roots: Objects = committedRoots.blobsLinkedAt("root").objects();

export const recordedStatements: Blobs = roots.rowsOf(recordSchema).blobsLinkedAt("object");
