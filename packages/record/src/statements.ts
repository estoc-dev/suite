import { committedRoots, type Objects, type Rows, roots } from "@estoc/query";
import { committedRootSchema } from "@estoc/store";
import { recordSchema } from "./record.ts";

/**
 * must: read these of a `RecordStore` or of the store it wraps, as every Record among the roots is read as one
 * that a `RecordStore` made of a root it was given.
 */
export const recordedStatements: Rows<typeof committedRootSchema> = committedRoots
  .rowsJoinedAt("root", roots.rowsOf(recordSchema))
  .rowsTaking(committedRootSchema, (taking) => [
    taking.fieldAt("root", "right", "object"),
    taking.fieldAt("revision", "left", "revision"),
  ]);

/**
 * must: validate a statement against the schema expected before its fields are used, as its type is only what
 * its bytes name.
 */
export const statements: Objects = recordedStatements.blobsLinkedAt("root").objects();
