import type { UntypedObject } from "@estoc/object";
import { ascending, descending, heldBlobs, heldObjects, placedBlobs } from "@estoc/query";
import { integer, link, schema } from "@estoc/schema";
import { recordSchema } from "@estoc/store";
import { type List, listOf } from "./list.ts";

const heldObjectRows = heldObjects.objectRows();

const placedRecordSchema = schema("Placed Record", { object: link<UntypedObject>(), place: integer() });

export const recordedStatementSchema = schema("Recorded Statement", {
  statement: link<UntypedObject>(),
  schema: link(),
  place: integer(),
});

/**
 * why: each statement is placed where its Record is and not where the statement is, since a statement
 * may be held before the runtime records it, as one a stranger sent.
 */
const recordedStatementRows = placedBlobs
  .rowsJoinedAt("blob", heldBlobs.rowsOf(recordSchema))
  .rowsTaking(placedRecordSchema, (taking) => [
    taking.fieldAt("object", "right", "object"),
    taking.fieldAt("place", "left", "place"),
  ])
  .rowsJoinedWhere(heldObjectRows, (sides) => [sides.same("object", "object")])
  .rowsTaking(recordedStatementSchema, (taking) => [
    taking.fieldAt("statement", "left", "object"),
    taking.fieldAt("schema", "right", "schema"),
    taking.fieldAt("place", "left", "place"),
  ]);

export const heldLinkSchema = schema("Held Link", { target: link(), source: link() });

export const heldLinks = heldObjectRows
  .rowsJoinedAtLinksOf("object")
  .rowsTaking(heldLinkSchema, (taking) => [
    taking.field("target", "right"),
    taking.fieldAt("source", "left", "object"),
  ]);

export const storeLists: readonly List[] = [
  listOf(recordedStatementRows, "Records", [descending("place")]),
  listOf(placedBlobs, "Blobs", [descending("place")]),
  listOf(heldObjectRows, "Objects", [ascending("schema"), ascending("object")]),
  listOf(heldLinks, "Links", [ascending("target"), ascending("source")]),
];
