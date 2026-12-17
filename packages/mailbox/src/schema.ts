import type { DataObject, TaggedObject } from "@estoc/object";
import { bytes, type DataOf, link, schema, unixMilliseconds } from "@estoc/schema";

export const mailboxSchema = schema("Mailbox", {
  key: bytes(),
  transport: link<DataObject>(),
});

export type MailboxData = DataOf<typeof mailboxSchema>;

export const mailboxKeySchema = schema("Mailbox Key", {
  mailbox: link<DataObject<MailboxData>>(),
  secret: link(),
});

export type MailboxKeyData = DataOf<typeof mailboxKeySchema>;

export const outboundSchema = schema("Outbound", {
  bundle: link<TaggedObject>(),
  mailbox: link<DataObject<MailboxData>>(),
  at: unixMilliseconds(),
});

export type OutboundData = DataOf<typeof outboundSchema>;
