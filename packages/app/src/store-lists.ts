import type { TaggedObject } from "@estoc/object";
import { ascending, committedBlobs, committedRoots, descending, heldBlobs, heldObjects } from "@estoc/query";
import { recordSchema } from "@estoc/record";
import { integer, link, schema } from "@estoc/schema";
import { type List, listOf } from "./list.ts";

const heldObjectRows = heldObjects.objectRows();

const committedRecordSchema = schema("Committed Record", { object: link<TaggedObject>(), revision: integer() });

export const recordedStatementSchema = schema("Recorded Statement", {
  statement: link<TaggedObject>(),
  schema: link(),
  revision: integer(),
});

/**
 * why: each statement is given the revision that made its Record a root and not its own, since a statement
 * may be held before the runtime records it, as one a stranger sent.
 */
const recordedStatementRows = committedRoots
  .rowsJoinedAt("root", heldBlobs.rowsOf(recordSchema))
  .rowsTaking(committedRecordSchema, (taking) => [
    taking.fieldAt("object", "right", "object"),
    taking.fieldAt("revision", "left", "revision"),
  ])
  .rowsJoinedWhere(heldObjectRows, (sides) => [sides.same("object", "object")])
  .rowsTaking(recordedStatementSchema, (taking) => [
    taking.fieldAt("statement", "left", "object"),
    taking.fieldAt("schema", "right", "schema"),
    taking.fieldAt("revision", "left", "revision"),
  ]);

export const heldLinkSchema = schema("Held Link", { target: link(), source: link() });

export const heldLinks = heldObjectRows
  .rowsJoinedAtLinksOf("object")
  .rowsTaking(heldLinkSchema, (taking) => [
    taking.field("target", "right"),
    taking.fieldAt("source", "left", "object"),
  ]);

export const storeLists: readonly List[] = [
  listOf(recordedStatementRows, "Records", [descending("revision"), ascending("statement")]),
  listOf(committedBlobs, "Blobs", [descending("revision"), ascending("blob")]),
  listOf(heldObjectRows, "Objects", [ascending("schema"), ascending("object")]),
  listOf(heldLinks, "Links", [ascending("target"), ascending("source")]),
];
