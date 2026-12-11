import type { EncodedObject, Schema } from "@estoc/object";
import { ascending, descending, heldBlobs, heldObjects, placedBlobs } from "@estoc/query";
import { integer, link, schema } from "@estoc/schema";
import { recordSchema } from "@estoc/store";
import { type List, listOf } from "./list.ts";

const placedRecordSchema = schema("Placed Record", { object: link<EncodedObject>(), place: integer() });

export const recordedStatementSchema = schema("Recorded Statement", {
  statement: link<EncodedObject>(),
  schema: link<Schema>(),
  place: integer(),
});

/**
 * why: each statement is placed where its Record is and not where the statement is, since a statement
 * may be held before the runtime records it, as one a stranger sent.
 */
const recordedStatementRows = placedBlobs
  .rowsJoinedAt("blob", heldBlobs.rowsOf(recordSchema))
  .rowsTaking(placedRecordSchema)
  .fieldAt("object", "right", "object")
  .fieldAt("place", "left", "place")
  .rows()
  .rowsJoinedWhere(heldObjects)
  .same("object", "object")
  .rows()
  .rowsTaking(recordedStatementSchema)
  .fieldAt("statement", "left", "object")
  .fieldAt("schema", "right", "schema")
  .fieldAt("place", "left", "place")
  .rows();

export const heldLinkSchema = schema("Held Link", { target: link(), source: link() });

export const heldLinks = heldObjects
  .rowsJoinedAtLinksOf("object")
  .rowsTaking(heldLinkSchema)
  .field("target", "right")
  .fieldAt("source", "left", "object")
  .rows();

export const storeLists: readonly List[] = [
  listOf(recordedStatementRows, "Records", [descending("place")]),
  listOf(placedBlobs, "Blobs", [descending("place")]),
  listOf(heldObjects, "Schemas", [ascending("schema"), ascending("object")]),
  listOf(heldLinks, "Links", [ascending("target"), ascending("source")]),
];
