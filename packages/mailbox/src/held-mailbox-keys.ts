import { type DataObject, type Link, LinkValue, readObject } from "@estoc/object";
import { recordedStatements } from "@estoc/query";
import { link, schema, secretSchema } from "@estoc/schema";
import type { Reading } from "@estoc/task";
import { MailboxKey } from "./key.ts";
import { mailboxKeySchema, mailboxSchema } from "./schema.ts";

const heldMailboxKeySchema = schema("Held Mailbox Key", {
  key: link<DataObject<typeof mailboxKeySchema>>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  secret: link(),
});

export const heldMailboxKeys = recordedStatements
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
  for (const { data } of await reading.snapshot.rowsOf(heldMailboxKeys.rowsWhere("key", new LinkValue(key)))) {
    const mailbox = await readObject(reading, data.mailbox.link, mailboxSchema);
    const secret = await readObject(reading, data.secret.link, secretSchema);
    const opener = await MailboxKey.fromSecretKey(secret.data.bytes);
    if (!opener.hasPublicKey(mailbox.data.key)) throw new Error(`${mailbox.link} names another key than ${key} holds`);
    return { mailbox, opener };
  }
  throw new Error(`${key} is not a Mailbox Key among the records of the store`);
}
