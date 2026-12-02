import type { SignedIdentityObject } from "@estoc/identity";
import type { Link } from "@estoc/object";
import { type Reading, ReceiveBundleTask, type Task, type TaskOutcome } from "@estoc/store";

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
    const { batch } = await new ReceiveBundleTask({ link: link as Link<never>, blobs: () => blobs }).outcomeAt(reading);
    return { output: undefined, batch };
  }
}
