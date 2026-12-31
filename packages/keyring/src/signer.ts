import { identityKit, type Signer } from "@estoc/identity";
import type { Link } from "@estoc/object";
import type { Reading } from "@estoc/task";
import { heldKeys } from "./held-keys.ts";

/**
 * must: a store that records a Secret Key holds its Secret as a blob like any other, so give the store,
 * a reading of it or the file it is kept in only to code trusted with the bytes of every key.
 */
export async function signerFor(key: Link<unknown>, reading: Reading): Promise<Signer> {
  const rows = await reading.bind(heldKeys.rowsWhere("key", key)).readRoots();
  for (const row of rows)
    return (await identityKit.secretKeys.read(await row.readLinkedObject(row.data.secretKey.link))).signer;
  throw new Error(`the store records no Secret Key of ${key}`);
}
