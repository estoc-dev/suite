import type { EncodedObject } from "@estoc/object";
import { array, bytes, type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";

/** `key` is an x25519 public key, 32 bytes. */
export const mailboxSchema = schema("Mailbox", {
  key: bytes(),
  transport: link<EncodedObject>(),
});

export type MailboxData = DataOf<typeof mailboxSchema>;

/** `secret` is the Secret that holds the x25519 secret key of the mailbox, 32 bytes. */
export const mailboxKeySchema = schema("Mailbox Key", {
  mailbox: link<EncodedObject<MailboxData>>(),
  secret: link(),
});

export type MailboxKeyData = DataOf<typeof mailboxKeySchema>;

/** `at` is by the clock of the device that recorded it. */
export const outboundSchema = schema("Outbound", {
  bundle: link<never>(),
  mailbox: link<EncodedObject<MailboxData>>(),
  at: unixMilliseconds(),
});

export type OutboundData = DataOf<typeof outboundSchema>;

/**
 * A grant with no `mailboxes` says the signer no longer takes the messages of whoever it is to.
 * `at` is by the signer's clock.
 */
export const mailboxGrantSchema = schema("Mailbox Grant", {
  to: link(),
  mailboxes: array(link<EncodedObject<MailboxData>>()),
  at: unixMilliseconds(),
});

export type MailboxGrantData = DataOf<typeof mailboxGrantSchema>;
