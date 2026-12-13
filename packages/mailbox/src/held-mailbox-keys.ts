import type { TypedObject } from "@estoc/object";
import { recordedStatements } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { type MailboxData, type MailboxKeyData, mailboxKeySchema } from "./schema.ts";

const heldMailboxKeySchema = schema("Held Mailbox Key", {
  key: link<TypedObject<MailboxKeyData>>(),
  mailbox: link<TypedObject<MailboxData>>(),
  secret: link(),
});

export const heldMailboxKeys = recordedStatements
  .rowsOf(mailboxKeySchema)
  .rowsTaking(heldMailboxKeySchema, (taking) => [
    taking.link("key"),
    taking.field("mailbox", "mailbox"),
    taking.field("secret", "secret"),
  ]);
