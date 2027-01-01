import type { Bundle } from "@estoc/bundle";
import { AbsentLinkedBlob, type DataObject, encodeObject, type Scope, type TaggedObject } from "@estoc/object";
import type { Reading } from "@estoc/task";
import { readOpenerOf } from "./held-mailbox-keys.ts";
import type { MailboxKey } from "./key.ts";
import { openedBundleSchema, type sealedBundleSchema } from "./schema.ts";

async function openCiphertext(
  ciphertext: Uint8Array,
  opener: MailboxKey,
  scope: Scope,
): Promise<TaggedObject | undefined> {
  let bundle: Bundle;
  try {
    bundle = await opener.open(ciphertext);
  } catch {
    return undefined;
  }
  try {
    return await bundle.readRootOver(scope);
  } catch (error) {
    if (error instanceof AbsentLinkedBlob) return undefined;
    throw error;
  }
}

export async function openBundle(
  sealedBundle: DataObject<typeof sealedBundleSchema>,
  reading: Reading,
): Promise<DataObject<typeof openedBundleSchema> | undefined> {
  const { mailbox, ciphertext } = sealedBundle.data;
  const opener = await readOpenerOf(mailbox.link, reading);
  const object = opener && (await openCiphertext(ciphertext, opener, reading.scope));
  return object && encodeObject(openedBundleSchema, { sealedBundle, object });
}
