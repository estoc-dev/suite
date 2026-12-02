import type { CurveScheme, KeyObject, SecretKeys, Signer } from "@estoc/identity";
import { type Link, LinkValue } from "@estoc/object";
import type { Reading, Task } from "@estoc/store";
import { heldKeys } from "./held-keys.ts";

/**
 * must: what is given a reading reads the bytes of every key, so the signers this hands out are no
 * boundary: give a keyring only to code trusted with every key.
 */
export class Keyring {
  readonly #secretKeys: SecretKeys;

  constructor(secretKeys: SecretKeys) {
    this.#secretKeys = secretKeys;
  }

  async generate(scheme: CurveScheme, task: Task): Promise<KeyObject> {
    const { link, key, blobs } = this.#secretKeys.encode(scheme, scheme.curve.randomSecretKey());
    await task.commit({ statements: [link], blobs });
    return key;
  }

  async signerFor(key: Link<unknown>, reading: Reading): Promise<Signer | undefined> {
    const rows = heldKeys.rowsWhere("key", new LinkValue(key)).boundTo(reading.snapshot);
    for await (const { data } of rows.orderedBy())
      return (await this.#secretKeys.read(data.secretKey.link, reading)).signer;
    return undefined;
  }
}
