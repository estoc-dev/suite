import type { Bundle } from "@estoc/bundle";
import { identityKit } from "@estoc/identity";
import { readObject } from "@estoc/object";
import { type Reading, ReceiveBundleTask, type Task, type TaskOutcome } from "@estoc/task";

/**
 * must: people answer by the identity versions a reading holds, so receive one that comes from
 * elsewhere in a task before the reading that asks the people for what goes by it, such as whether
 * a signature that carries it is honored.
 */
export class ReceiveIdentityVersionTask implements Task<void> {
  readonly #bundle: Bundle;

  constructor(bundle: Bundle) {
    this.#bundle = bundle;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<void>> {
    const { output: inbound, batch } = await new ReceiveBundleTask(this.#bundle).outcomeAt(reading);
    await identityKit.signedIdentities.read(await readObject(inbound.data.bundle));
    return { output: undefined, batch };
  }
}
