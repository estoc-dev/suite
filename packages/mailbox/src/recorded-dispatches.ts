import type { DataObject, DataOf, TaggedObject } from "@estoc/object";
import { type RowQuery, roots } from "@estoc/query";
import { link, optional, schema, string, unixMilliseconds } from "@estoc/schema";
import { dispatchSchema, type mailboxSchema, outboundSchema, undeliveredDispatchSchema } from "./schema.ts";

const dispatchFields = {
  dispatch: link<DataObject<typeof dispatchSchema>>(),
  bundle: link<TaggedObject>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
};

const dispatchOfRootsSchema = schema("Dispatch Of Roots", dispatchFields);

const dispatchWithOutboundSchema = schema("Dispatch With Outbound", {
  ...dispatchFields,
  outbound: optional(link<DataObject<typeof outboundSchema>>()),
});

const recordedDispatchSchema = schema("Recorded Dispatch", {
  ...dispatchFields,
  outbound: optional(link<DataObject<typeof outboundSchema>>()),
  undeliveredKind: optional(string()),
});

export type RecordedDispatchData = DataOf<typeof recordedDispatchSchema>;

const dispatchesOfRoots = roots
  .rowsOf(dispatchSchema)
  .rowsTaking(dispatchOfRootsSchema, (taking) => [
    taking.link("dispatch"),
    taking.field("bundle", "bundle"),
    taking.field("mailbox", "mailbox"),
    taking.field("at", "at"),
  ]);

const dispatchesWithOutbounds = dispatchesOfRoots
  .rowsLeftJoinedWhere(roots.rowsOf(outboundSchema), (sides) => [sides.same("dispatch", "dispatch")])
  .rowsTaking(dispatchWithOutboundSchema, (taking) => [
    taking.fieldAt("dispatch", "left", "dispatch"),
    taking.fieldAt("bundle", "left", "bundle"),
    taking.fieldAt("mailbox", "left", "mailbox"),
    taking.fieldAt("at", "left", "at"),
    taking.field("outbound", "right"),
  ]);

/**
 * must: a row says what the store records of a Dispatch and not what its mailbox holds. One with an `outbound`
 * was taken there. One with neither an `outbound` nor an `undeliveredKind` has no end that the store records,
 * which is so before it is sent, while it is sent, and where the store did not come to record how that ended.
 */
export const recordedDispatches: RowQuery<typeof recordedDispatchSchema> = dispatchesWithOutbounds
  .rowsLeftJoinedWhere(roots.rowsOf(undeliveredDispatchSchema), (sides) => [sides.same("dispatch", "dispatch")])
  .rowsTaking(recordedDispatchSchema, (taking) => [
    taking.fieldAt("dispatch", "left", "dispatch"),
    taking.fieldAt("bundle", "left", "bundle"),
    taking.fieldAt("mailbox", "left", "mailbox"),
    taking.fieldAt("at", "left", "at"),
    taking.fieldAt("outbound", "left", "outbound"),
    taking.fieldAt("undeliveredKind", "right", "kind"),
  ]);

export const pendingDispatches: RowQuery<typeof recordedDispatchSchema> = recordedDispatches
  .rowsLacking("outbound")
  .rowsLacking("undeliveredKind");
