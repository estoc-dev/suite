import type { DataObject, TaggedObject } from "@estoc/object";
import { type RowQuery, roots } from "@estoc/query";
import { link, optional, schema, unixMilliseconds } from "@estoc/schema";
import { dispatchSchema, type mailboxSchema, outboundSchema } from "./schema.ts";

const dispatchFields = {
  dispatch: link<DataObject<typeof dispatchSchema>>(),
  bundle: link<TaggedObject>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
};

const dispatchOfRootsSchema = schema("Dispatch Of Roots", dispatchFields);

const recordedDispatchSchema = schema("Recorded Dispatch", {
  ...dispatchFields,
  outbound: optional(link<DataObject<typeof outboundSchema>>()),
});

const dispatchesOfRoots = roots
  .rowsOf(dispatchSchema)
  .rowsTaking(dispatchOfRootsSchema, (taking) => [
    taking.link("dispatch"),
    taking.field("bundle", "bundle"),
    taking.field("mailbox", "mailbox"),
    taking.field("at", "at"),
  ]);

/**
 * must: an Outbound is recorded in a store by what delivers its Dispatches alone. A row with no `outbound` says
 * only that the store records none, so it says that the Dispatch was not delivered where nothing else delivers it.
 */
export const recordedDispatches: RowQuery<typeof recordedDispatchSchema> = dispatchesOfRoots
  .rowsLeftJoinedWhere(roots.rowsOf(outboundSchema), (sides) => [sides.same("dispatch", "dispatch")])
  .rowsTaking(recordedDispatchSchema, (taking) => [
    taking.fieldAt("dispatch", "left", "dispatch"),
    taking.fieldAt("bundle", "left", "bundle"),
    taking.fieldAt("mailbox", "left", "mailbox"),
    taking.fieldAt("at", "left", "at"),
    taking.field("outbound", "right"),
  ]);

export const undeliveredDispatches: RowQuery<typeof recordedDispatchSchema> =
  recordedDispatches.rowsLacking("outbound");
