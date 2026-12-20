import { identityKit, type Signer } from "@estoc/identity";
import { type Link, LinkValue } from "@estoc/object";
import type { Reading } from "@estoc/task";
import { heldKeys } from "./held-keys.ts";

/**
 * must: a store that records a Secret Key holds its Secret as a blob like any other, so give the store,
 * a reading of it or the file it is kept in only to code trusted with the bytes of every key.
 */
export async function signerFor(key: Link<unknown>, reading: Reading): Promise<Signer | undefined> {
  const rows = heldKeys.rowsWhere("key", new LinkValue(key));
  for (const { data } of await reading.snapshot.rowsOf(rows))
    return (await identityKit.secretKeys.read(await reading.readObject(data.secretKey.link))).signer;
  return undefined;
}
