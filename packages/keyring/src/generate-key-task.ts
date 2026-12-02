import type { CurveScheme, KeyObject, SecretKeys } from "@estoc/identity";
import type { Task, TaskOutcome } from "@estoc/store";

export class GenerateKeyTask implements Task<KeyObject> {
  readonly #secretKeys: SecretKeys;
  readonly #scheme: CurveScheme;

  constructor(secretKeys: SecretKeys, scheme: CurveScheme) {
    this.#secretKeys = secretKeys;
    this.#scheme = scheme;
  }

  async outcomeAt(): Promise<TaskOutcome<KeyObject>> {
    const { link, key, blobs } = this.#secretKeys.encode(this.#scheme, this.#scheme.curve.randomSecretKey());
    return { output: key, batch: { statements: [link], blobs } };
  }
}
