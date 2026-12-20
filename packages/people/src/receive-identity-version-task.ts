import type { SignedIdentity } from "@estoc/identity";
import { Closure } from "@estoc/object";
import { type Reading, ReceiveBundleTask, type Task, type TaskOutcome } from "@estoc/task";

/**
 * must: people answer by the identity versions a reading holds, so receive one that comes from
 * elsewhere in a task before the reading that asks the people for what goes by it, such as whether
 * a signature that carries it is honored.
 */
export class ReceiveIdentityVersionTask implements Task<void> {
  readonly #signedIdentity: SignedIdentity;

  constructor(signedIdentity: SignedIdentity) {
    this.#signedIdentity = signedIdentity;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<void>> {
    const { root, blobs } = await Closure.readFrom(this.#signedIdentity.object);
    const { batch } = await new ReceiveBundleTask({ link: root.link, blobs: () => blobs.values() }).outcomeAt(reading);
    return { output: undefined, batch };
  }
}
