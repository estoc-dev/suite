import type { DataObject, TaggedObject } from "@estoc/object";
import { boolean, bytes, link, optional, schema, string, unixMilliseconds } from "@estoc/schema";

export const mailboxSchema = schema("Mailbox", {
  key: bytes(),
  transport: link<DataObject>(),
});

export const mailboxKeySchema = schema("Mailbox Key", {
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  secret: link(),
});

/**
 * - why: a ciphertext does not say which key it was sealed to, so a Sealed Bundle names the mailbox of that key.
 * - must: take `mailbox` only for what the writer of the Sealed Bundle says, as a ciphertext that opens shows the key
 *   that it was sealed to, which more than one mailbox may have.
 */
export const sealedBundleSchema = schema("Sealed Bundle", {
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  ciphertext: bytes(),
});

/**
 * - why: it is not an Inbound, as opening is done by the receiver alone and nothing is handed over by it.
 * - must: take it for what the Sealed Bundle opened to only where it is among the `recordedOpenedBundles` of your own
 *   store, as anyone can write one that links a Sealed Bundle to an unrelated object.
 * - must: verify what you read of `object`, as anyone can seal to a mailbox.
 */
export const openedBundleSchema = schema("Opened Bundle", {
  sealedBundle: link<DataObject<typeof sealedBundleSchema>>(),
  object: link<TaggedObject>(),
});

export const outboundSchema = schema("Outbound", {
  bundle: link<TaggedObject>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
});

/**
 * - must: write one as a root only where the user of the store asks for `bundle` to be delivered, as the delivery
 *   service delivers each that is written as a root.
 * - why: `after` is the Delivery Outcome that the user asks again on seeing, and not the time of asking, so asking
 *   twice on one outcome is one request, and none is asked again while nothing is known to have come of it.
 */
export const deliverBundleSchema = schema("Deliver Bundle", {
  bundle: link<TaggedObject>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  after: optional(link()),
});

/** why: `isAccepted` is left out where it is not known, as a mailbox may take a bundle whose sender gets no answer. */
export const deliveryOutcomeSchema = schema("Delivery Outcome", {
  request: link<DataObject<typeof deliverBundleSchema>>(),
  isAccepted: optional(boolean()),
  problem: optional(string()),
  at: unixMilliseconds(),
});
