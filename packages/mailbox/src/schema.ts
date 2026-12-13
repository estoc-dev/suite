import type { TypedObject } from "@estoc/object";
import { bytes, type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";

export const mailboxSchema = schema("Mailbox", {
  key: bytes(),
  transport: link<TypedObject>(),
});

export type MailboxData = DataOf<typeof mailboxSchema>;

export const mailboxKeySchema = schema("Mailbox Key", {
  mailbox: link<TypedObject<MailboxData>>(),
  secret: link(),
});

export type MailboxKeyData = DataOf<typeof mailboxKeySchema>;

export const outboundSchema = schema("Outbound", {
  bundle: link<never>(),
  mailbox: link<TypedObject<MailboxData>>(),
  at: unixMilliseconds(),
});

export type OutboundData = DataOf<typeof outboundSchema>;
