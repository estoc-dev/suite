import type { DataObject, TaggedObject } from "@estoc/object";
import { bytes, link, schema, unixMilliseconds } from "@estoc/schema";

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
 * - why: `at` tells one Dispatch of a bundle to a mailbox from the next, so a bundle is sent there again by a
 *   Dispatch of another time.
 */
export const dispatchSchema = schema("Dispatch", {
  bundle: link<TaggedObject>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
});

/**
 * why: an Outbound holds its Dispatch alone and no time of its own, as the store tells when each of its blobs
 * came. So a Dispatch that is delivered twice gives one Outbound.
 */
export const outboundSchema = schema("Outbound", { dispatch: link<DataObject<typeof dispatchSchema>>() });
