import { DataObject, type Link } from "@estoc/object";
import { roots } from "@estoc/query";
import { link, schema, secretSchema } from "@estoc/schema";
import type { Reading } from "@estoc/task";
import { MailboxKey } from "./key.ts";
import { mailboxKeySchema, mailboxSchema } from "./schema.ts";

const heldMailboxKeySchema = schema("Held Mailbox Key", {
  key: link<DataObject<typeof mailboxKeySchema>>(),
  mailbox: link<DataObject<typeof mailboxSchema>>(),
  secret: link(),
});

export const heldMailboxKeys = roots
  .rowsOf(mailboxKeySchema)
  .rowsTaking(heldMailboxKeySchema, (taking) => [
    taking.link("key"),
    taking.field("mailbox", "mailbox"),
    taking.field("secret", "secret"),
  ]);

interface MailboxWithOpener {
  readonly mailbox: DataObject<typeof mailboxSchema>;
  readonly opener: MailboxKey;
}

async function readMailboxWithOpener(heldKey: DataObject<typeof heldMailboxKeySchema>): Promise<MailboxWithOpener> {
  const mailbox = new DataObject(await heldKey.readLinkedObject(heldKey.data.mailbox.link), mailboxSchema);
  const secret = new DataObject(await heldKey.readLinkedObject(heldKey.data.secret.link), secretSchema);
  const opener = await MailboxKey.fromSecretKey(secret.data.bytes);
  if (!opener.hasPublicKey(mailbox.data.key))
    throw new Error(`${mailbox.link} names another key than ${heldKey.data.key.link} holds`);
  return { mailbox, opener };
}

export async function readMailboxKey(
  key: Link<DataObject<typeof mailboxKeySchema>>,
  reading: Reading,
): Promise<MailboxWithOpener> {
  const [heldKey] = await reading.bind(heldMailboxKeys.rowsWhere("key", key)).readRoots();
  if (heldKey === undefined) throw new Error(`${key} is not a Mailbox Key among the roots of the store`);
  return readMailboxWithOpener(heldKey);
}

/** why: one Mailbox Key of the mailbox is read, as each holds the secret key of the public key that it names. */
export async function readOpenerOf(
  mailbox: Link<DataObject<typeof mailboxSchema>>,
  reading: Reading,
): Promise<MailboxKey | undefined> {
  const [heldKey] = await reading.bind(heldMailboxKeys.rowsWhere("mailbox", mailbox)).readRoots();
  return heldKey && (await readMailboxWithOpener(heldKey)).opener;
}
