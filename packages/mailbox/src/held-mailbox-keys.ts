import { DataObject, type Link } from "@estoc/object";
import { statements } from "@estoc/record";
import { link, schema, secretSchema } from "@estoc/schema";
import type { Reading } from "@estoc/task";
import { MailboxKey } from "./key.ts";
import { mailboxKeySchema, mailboxSchema } from "./schema.ts";

const heldMailboxKeySchema = schema("Held Mailbox Key", {
  key: link<DataObject<typeof mailboxKeySchema>>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  secret: link(),
});

export const heldMailboxKeys = statements
  .rowsOf(mailboxKeySchema)
  .rowsTaking(heldMailboxKeySchema, (taking) => [
    taking.link("key"),
    taking.field("mailbox", "mailbox"),
    taking.field("secret", "secret"),
  ]);

export async function readMailboxKey(
  key: Link<DataObject<typeof mailboxKeySchema>>,
  reading: Reading,
): Promise<{ readonly mailbox: DataObject<typeof mailboxSchema>; readonly opener: MailboxKey }> {
  const keys = await reading.bind(heldMailboxKeys.rowsWhere("key", key)).readRoots();
  for (const heldKey of keys) {
    const mailbox = new DataObject(await heldKey.readLinkedObject(heldKey.data.mailbox.link), mailboxSchema);
    const secret = new DataObject(await heldKey.readLinkedObject(heldKey.data.secret.link), secretSchema);
    const opener = await MailboxKey.fromSecretKey(secret.data.bytes);
    if (!opener.hasPublicKey(mailbox.data.key)) throw new Error(`${mailbox.link} names another key than ${key} holds`);
    return { mailbox, opener };
  }
  throw new Error(`${key} is not a Mailbox Key among the records of the store`);
}
