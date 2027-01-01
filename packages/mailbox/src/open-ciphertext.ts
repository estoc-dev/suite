import type { Bundle } from "@estoc/bundle";
import { AbsentLinkedBlob, type Scope, type TaggedObject } from "@estoc/object";
import type { MailboxKey } from "./key.ts";

export async function openCiphertext(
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
