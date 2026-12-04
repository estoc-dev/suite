import { identityKit, type Signer } from "@estoc/identity";
import { type Link, LinkValue } from "@estoc/object";
import type { Reading } from "@estoc/store";
import { heldKeys } from "./held-keys.ts";

/**
 * must: a store that records a Secret Key holds its Secret as a blob like any other, so give the store,
 * a reading of it or the file it is kept in only to code trusted with the bytes of every key.
 */
export class Keyring {
  async signerFor(key: Link<unknown>, reading: Reading): Promise<Signer | undefined> {
    const rows = heldKeys.rowsWhere("key", new LinkValue(key)).boundTo(reading.snapshot);
    for await (const { data } of rows.orderedBy())
      return (await identityKit.secretKeys.read(data.secretKey.link, reading)).signer;
    return undefined;
  }
}
