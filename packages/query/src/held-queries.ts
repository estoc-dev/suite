import { inputOf } from "./input.ts";
import { objectType } from "./member-type.ts";
import type { ObjectQuery, Query } from "./queries.ts";

/**
 * - why: made in a module that the modules of the queries and of the kinds do not load, as those load each
 *   other, and a query made at the top of one of them may come before the class it is of.
 * - must: validate a root against the schema expected before its fields are used, as its type is only what
 *   its bytes name.
 * - must: take a blob for what was committed to a store as a root only where it is among `roots` read of a
 *   snapshot of that store. A blob that a root leads to may be an attachment or what a stranger sent, and
 *   `roots` of another input are whatever objects it was made of.
 */
export const roots: ObjectQuery = inputOf(objectType);

export const heldBlobs: Query = roots.closure();

/**
 * must: validate an object against the schema expected before its fields are used, as its type is only
 * what its bytes name, and anyone can send a bundle with any object in it.
 */
export const heldObjects: ObjectQuery = heldBlobs.objects();
