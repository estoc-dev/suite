import type { DataObject, TaggedObject } from "@estoc/object";
import { bytes, link, optional, schema, string } from "@estoc/schema";

export const mailboxSchema = schema("Mailbox", {
  key: bytes(),
  transport: link<DataObject>(),
});

export const mailboxKeySchema = schema("Mailbox Key", {
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  secret: link(),
});

/**
 * - must: record one as a root to have the bundle sent, as it says that the bundle is to be sent to the mailbox
 *   and not that it was.
 * - why: a host performs `deliver` once for a Dispatch, and `after` tells one Dispatch of a bundle from the next.
 *   So a bundle that was not delivered is sent again by a Dispatch that names the one it follows, which whoever
 *   wrote the first decides, and one asked for twice after the same Dispatch, to the same mailbox, is the same
 *   Dispatch.
 */
export const dispatchSchema = schema("Dispatch", {
  bundle: link<TaggedObject>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  after: optional(link<TaggedObject>()),
});

/**
 * why: an Outbound holds its Dispatch alone and no time of its own, as the store tells when each of its blobs
 * came. So a Dispatch that is delivered twice gives one Outbound.
 */
export const outboundSchema = schema("Outbound", { dispatch: link<DataObject<typeof dispatchSchema>>() });

/**
 * - why: `kind` is the kind of the `UndeliveredMessage` that the Dispatch was turned back with. One to send
 *   `later` is recorded as much as one turned back as `gone` or as `refused`, as it too ends the one time that
 *   `deliver` is performed for a Dispatch.
 * - must: read one as what the sender was told and not as what the mailbox holds, as a mailbox may have taken
 *   a bundle whose answer did not come.
 */
export const undeliveredDispatchSchema = schema("Undelivered Dispatch", {
  dispatch: link<DataObject<typeof dispatchSchema>>(),
  kind: string(),
});
