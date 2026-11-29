import type { CurveScheme, KeyObject, SecretKeys, Signer } from "@estoc/identity";
import { type Link, LinkValue } from "@estoc/object";
import type { Store } from "@estoc/store";
import { heldKeys } from "./held-keys.ts";

/**
 * What is given the store reads the bytes of every key, so the signers this hands out are a shape
 * for callers to work with and no boundary.
 */
export class Keyring {
  readonly #store: Store;
  readonly #secretKeys: SecretKeys;

  constructor(store: Store, secretKeys: SecretKeys) {
    this.#store = store;
    this.#secretKeys = secretKeys;
  }

  async generate(scheme: CurveScheme): Promise<KeyObject> {
    const { link, key, blobs } = this.#secretKeys.encode(scheme, scheme.curve.randomSecretKey());
    await this.#store.record({ statements: [link], blobs });
    return key;
  }

  async signerFor(key: Link<unknown>): Promise<Signer | undefined> {
    const rows = heldKeys.rowsWhere("key", new LinkValue(key)).boundTo(await this.#store.snapshot());
    for await (const { data } of rows.orderedBy())
      return (await this.#secretKeys.read(data.secretKey.link, this.#store)).signer;
    return undefined;
  }
}
