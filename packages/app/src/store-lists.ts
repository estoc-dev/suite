import type { TaggedObject } from "@estoc/object";
import { ascending, committedBlobs, descending, heldObjects } from "@estoc/query";
import { recordedStatements } from "@estoc/record";
import { integer, link, schema } from "@estoc/schema";
import { type List, listOf } from "./list.ts";

const heldObjectRows = heldObjects.objectRows();

export const recordedStatementSchema = schema("Recorded Statement", {
  statement: link<TaggedObject>(),
  schema: link(),
  revision: integer(),
});

const recordedStatementRows = recordedStatements
  .rowsJoinedWhere(heldObjectRows, (sides) => [sides.same("root", "object")])
  .rowsTaking(recordedStatementSchema, (taking) => [
    taking.fieldAt("statement", "left", "root"),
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
