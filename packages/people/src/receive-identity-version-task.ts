import type { SignedIdentityObject } from "@estoc/identity";
import { type Reading, ReceiveBundleTask, type Task, type TaskOutcome } from "@estoc/task";

/**
 * must: people answer by the identity versions a reading holds, so receive one that comes from
 * elsewhere in a task before the reading that asks the people for what goes by it, such as whether
 * a signature that carries it is honored.
 */
export class ReceiveIdentityVersionTask implements Task<void> {
  readonly #signedIdentity: SignedIdentityObject;

  constructor(signedIdentity: SignedIdentityObject) {
    this.#signedIdentity = signedIdentity;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<void>> {
    const { link, blobs } = this.#signedIdentity;
    const { batch } = await new ReceiveBundleTask({ link, blobs: () => blobs }).outcomeAt(reading);
    return { output: undefined, batch };
  }
}
