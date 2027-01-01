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
 * - why: a ciphertext does not say which key it was sealed to, so a Sealed Bundle names the mailbox of that key.
 * - must: take `mailbox` only for what the writer of the Sealed Bundle says, as a ciphertext that opens shows the key
 *   that it was sealed to, which more than one mailbox may have.
 */
export const sealedBundleSchema = schema("Sealed Bundle", {
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  ciphertext: bytes(),
});

export const outboundSchema = schema("Outbound", {
  bundle: link<TaggedObject>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  at: unixMilliseconds(),
});
