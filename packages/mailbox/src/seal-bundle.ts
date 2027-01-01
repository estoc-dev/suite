import { type Closure, type DataObject, encodeObject } from "@estoc/object";
import { MailboxPublicKey } from "./key.ts";
import { type mailboxSchema, sealedBundleSchema } from "./schema.ts";

export async function sealBundle(
  closure: Closure,
  mailbox: DataObject<typeof mailboxSchema>,
): Promise<DataObject<typeof sealedBundleSchema>> {
  const key = await MailboxPublicKey.decode(mailbox.data.key);
  return encodeObject(sealedBundleSchema, { mailbox, ciphertext: await key.seal(closure) });
}
