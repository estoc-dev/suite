import { type CurveScheme, identityKit, type Key } from "@estoc/identity";
import type { Task, TaskOutcome } from "@estoc/task";

export class GenerateKeyTask implements Task<Key> {
  readonly #scheme: CurveScheme;

  constructor(scheme: CurveScheme) {
    this.#scheme = scheme;
  }

  async outcomeAt(): Promise<TaskOutcome<Key>> {
    const { link, key, blobs } = identityKit.secretKeys.generate(this.#scheme);
    return { output: key, batch: { statements: [link], blobs } };
  }
}
