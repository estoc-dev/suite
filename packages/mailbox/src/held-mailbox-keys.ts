import { recordedStatements } from "@estoc/collection";
import type { EncodedObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { type MailboxData, type MailboxKeyData, mailboxKeySchema } from "./schema.ts";

const heldMailboxKeySchema = schema("Held Mailbox Key", {
  key: link<EncodedObject<MailboxKeyData>>(),
  mailbox: link<EncodedObject<MailboxData>>(),
  secret: link(),
});

export const heldMailboxKeys = recordedStatements
  .rowsOf(mailboxKeySchema)
  .rowsTaking(heldMailboxKeySchema)
  .link("key")
  .field("mailbox", "mailbox")
  .field("secret", "secret")
  .rows();
