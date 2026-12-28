import { ascending, heldBlobs, heldObjects } from "@estoc/query";
import { statements } from "@estoc/record";
import { link, schema } from "@estoc/schema";
import { type List, listOf } from "./list.ts";

const heldObjectRows = heldObjects.objectRows();

export const heldLinkSchema = schema("Held Link", { target: link(), source: link() });

export const heldLinks = heldObjectRows
  .rowsJoinedAtLinksOf("object")
  .rowsTaking(heldLinkSchema, (taking) => [
    taking.field("target", "right"),
    taking.fieldAt("source", "left", "object"),
  ]);

export const storeLists: readonly List[] = [
  listOf(statements.objectRows(), "Records", [ascending("schema"), ascending("object")]),
  listOf(heldBlobs.blobRows(), "Blobs", [ascending("blob")]),
  listOf(heldObjectRows, "Objects", [ascending("schema"), ascending("object")]),
  listOf(heldLinks, "Links", [ascending("target"), ascending("source")]),
];
