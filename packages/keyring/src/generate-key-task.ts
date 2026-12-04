import { type CurveScheme, identityKit, type KeyObject } from "@estoc/identity";
import type { Task, TaskOutcome } from "@estoc/store";

export class GenerateKeyTask implements Task<KeyObject> {
  readonly #scheme: CurveScheme;

  constructor(scheme: CurveScheme) {
    this.#scheme = scheme;
  }

  async outcomeAt(): Promise<TaskOutcome<KeyObject>> {
    const { link, key, blobs } = identityKit.secretKeys.generate(this.#scheme);
    return { output: key, batch: { statements: [link], blobs } };
  }
}
