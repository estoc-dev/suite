import type { SignedIdentityObject } from "@estoc/identity";
import { joinedBatch } from "@estoc/store";
import { type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/task";

export class WriteIdentityVersionTask implements Task<void> {
  readonly #signedIdentity: SignedIdentityObject;

  constructor(signedIdentity: SignedIdentityObject) {
    this.#signedIdentity = signedIdentity;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<void>> {
    const { link, blobs } = this.#signedIdentity;
    return { output: undefined, batch: joinedBatch({ roots: [link], blobs }, writtenObjectsOf([link], at)) };
  }
}
