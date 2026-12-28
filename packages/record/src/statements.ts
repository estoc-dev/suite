import { type ObjectQuery, roots } from "@estoc/query";
import { recordSchema } from "./record.ts";

/**
 * - must: read these of a `RecordStore` or of the store it wraps, as every Record among the roots is read as one
 *   that a `RecordStore` made of a root it was given.
 * - must: validate a statement against the schema expected before its fields are used, as its type is only what
 *   its bytes name.
 */
export const statements: ObjectQuery = roots.rowsOf(recordSchema).blobsLinkedAt("object").objects();
