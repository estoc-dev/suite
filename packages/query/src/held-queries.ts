import { integer, link, schema } from "@estoc/schema";
import { committedBlobSchema, committedRootSchema } from "./blob-rows.ts";
import { inputOf } from "./input.ts";
import { objectType, rowType } from "./member-type.ts";
import { ascending } from "./ordering.ts";
import type { ObjectQuery, Query, RowQuery } from "./queries.ts";

/**
 * why: made in a module that the modules of the queries and of the kinds do not load, as those load each
 * other, and a query made at the top of one of them may come before the class it is of.
 */
export const committedRoots: RowQuery<typeof committedRootSchema> = inputOf(
  rowType(committedRootSchema, (links) => [links.typeForField("root", objectType)]),
);

/**
 * must: validate a root against the schema expected before its fields are used, as its type is only what
 * its bytes name.
 */
export const roots: ObjectQuery = committedRoots.collectionLinkedAt("root", objectType);

/**
 * must: take a blob for what was committed to the store as a root only where it is among `roots`, as a blob
 * may as well be an attachment or what a stranger sent.
 */
export const heldBlobs: Query = roots.closure();

/**
 * must: validate an object against the schema expected before its fields are used, as its type is only
 * what its bytes name, and anyone can send a bundle with any object in it. Take it for what was committed to
 * the store as a root only where it is among `roots`.
 */
export const heldObjects: ObjectQuery = heldBlobs.objects();

const reachedBlobSchema = schema("Reached Blob", { blob: link(), revision: integer() });

const firstReachedBlobs = committedRoots
  .rowsJoinedAtClosureOf("root")
  .rowsTaking(reachedBlobSchema, (taking) => [
    taking.field("blob", "right"),
    taking.fieldAt("revision", "left", "revision"),
  ])
  .groupedBy("blob")
  .rowsOfEachGroup((reached) =>
    reached.orderedBy(ascending("revision")).rowsWithin("index", 0, 1).collectionLinkedAt("row", reached.memberType),
  );

/**
 * must: validate a blob against the schema expected before its fields are used, as the link under `schema` is
 * only what its bytes name, and anyone can send a bundle with any blob in it. Take it for what was committed
 * to the store as a root only where it is among `roots`.
 */
export const committedBlobs: RowQuery<typeof committedBlobSchema> = firstReachedBlobs
  .rowsJoinedWhere(heldBlobs.blobRows(), (sides) => [sides.same("blob", "blob")])
  .rowsTaking(committedBlobSchema, (taking) => [
    taking.fieldAt("blob", "left", "blob"),
    taking.fieldAt("revision", "left", "revision"),
    taking.fieldAt("size", "right", "size"),
    taking.fieldAt("schema", "right", "schema"),
  ]);
