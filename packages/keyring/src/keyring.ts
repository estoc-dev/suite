import type { CurveScheme, KeyObject, SecretKeys, Signer } from "@estoc/identity";
import { type Link, LinkValue } from "@estoc/object";
import type { Task } from "@estoc/store";
import { heldKeys } from "./held-keys.ts";

/**
 * What is given a task reads the bytes of every key, so the signers this hands out are a shape for
 * callers to work with and no boundary.
 */
export class Keyring {
  readonly #secretKeys: SecretKeys;

  constructor(secretKeys: SecretKeys) {
    this.#secretKeys = secretKeys;
  }

  async generate(scheme: CurveScheme, task: Task): Promise<KeyObject> {
    const { link, key, blobs } = this.#secretKeys.encode(scheme, scheme.curve.randomSecretKey());
    await task.record({ statements: [link], blobs });
    return key;
  }

  async signerFor(key: Link<unknown>, task: Task): Promise<Signer | undefined> {
    const rows = heldKeys.rowsWhere("key", new LinkValue(key)).boundTo(task.snapshot);
    for await (const { data } of rows.orderedBy())
      return (await this.#secretKeys.read(data.secretKey.link, task)).signer;
    return undefined;
  }
}
