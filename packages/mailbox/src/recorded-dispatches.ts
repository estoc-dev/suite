import type { DataObject, DataOf, TaggedObject } from "@estoc/object";
import { type RowQuery, roots } from "@estoc/query";
import { link, optional, schema, string } from "@estoc/schema";
import { deliver } from "./deliver.ts";
import { dispatchSchema, type mailboxSchema, outboundSchema, undeliveredDispatchSchema } from "./schema.ts";

const dispatchFields = {
  dispatch: link<DataObject<typeof dispatchSchema>>(),
  bundle: link<TaggedObject>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  after: optional(link<TaggedObject>()),
};

const dispatchOfRootsSchema = schema("Dispatch Of Roots", dispatchFields);

const requestedDispatchFields = {
  ...dispatchFields,
  request: optional(link<DataObject<typeof deliver.requestSchema>>()),
};

const dispatchWithRequestSchema = schema("Dispatch With Request", requestedDispatchFields);

const dispatchWithOutboundSchema = schema("Dispatch With Outbound", {
  ...requestedDispatchFields,
  outbound: optional(link<DataObject<typeof outboundSchema>>()),
});

const recordedDispatchSchema = schema("Recorded Dispatch", {
  ...requestedDispatchFields,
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
    taking.field("after", "after"),
  ]);

const dispatchesWithRequests = dispatchesOfRoots
  .rowsLeftJoinedWhere(roots.rowsOf(deliver.requestSchema), (sides) => [sides.same("dispatch", "dispatch")])
  .rowsTaking(dispatchWithRequestSchema, (taking) => [
    taking.fieldAt("dispatch", "left", "dispatch"),
    taking.fieldAt("bundle", "left", "bundle"),
    taking.fieldAt("mailbox", "left", "mailbox"),
    taking.fieldAt("after", "left", "after"),
    taking.field("request", "right"),
  ]);

const dispatchesWithOutbounds = dispatchesWithRequests
  .rowsLeftJoinedWhere(roots.rowsOf(outboundSchema), (sides) => [sides.same("dispatch", "dispatch")])
  .rowsTaking(dispatchWithOutboundSchema, (taking) => [
    taking.fieldAt("dispatch", "left", "dispatch"),
    taking.fieldAt("bundle", "left", "bundle"),
    taking.fieldAt("mailbox", "left", "mailbox"),
    taking.fieldAt("after", "left", "after"),
    taking.fieldAt("request", "left", "request"),
    taking.field("outbound", "right"),
  ]);

/**
 * must: a row says what the store records of a Dispatch and not what its mailbox holds. One with an `outbound`
 * was handed on by its transport. One with a `request` and neither an `outbound` nor an `undeliveredKind` was
 * given to `deliver` and has no end that the store records, which is so while it is sent and where the store did
 * not come to record how that ended.
 */
export const recordedDispatches: RowQuery<typeof recordedDispatchSchema> = dispatchesWithOutbounds
  .rowsLeftJoinedWhere(roots.rowsOf(undeliveredDispatchSchema), (sides) => [sides.same("dispatch", "dispatch")])
  .rowsTaking(recordedDispatchSchema, (taking) => [
    taking.fieldAt("dispatch", "left", "dispatch"),
    taking.fieldAt("bundle", "left", "bundle"),
    taking.fieldAt("mailbox", "left", "mailbox"),
    taking.fieldAt("after", "left", "after"),
    taking.fieldAt("request", "left", "request"),
    taking.fieldAt("outbound", "left", "outbound"),
    taking.fieldAt("undeliveredKind", "right", "kind"),
  ]);

export const pendingDispatches: RowQuery<typeof recordedDispatchSchema> = recordedDispatches.rowsLacking("request");
