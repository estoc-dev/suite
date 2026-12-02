import { identityKit, type SignedIdentityObject } from "@estoc/identity";
import type { Keyring } from "@estoc/keyring";
import type { Link } from "@estoc/object";
import { peopleIn } from "@estoc/people";
import type { Reading, Task, TaskOutcome } from "@estoc/store";
import { batchWriting } from "./batch-writing.ts";
import { rootSigner } from "./notary.ts";

export class SetUpNotaryTask implements Task<SignedIdentityObject> {
  readonly #keyring: Pick<Keyring, "signerFor">;
  readonly #root: Link<unknown>;

  constructor(keyring: Pick<Keyring, "signerFor">, root: Link<unknown>) {
    this.#keyring = keyring;
    this.#root = root;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<SignedIdentityObject>> {
    const person = await peopleIn(reading).personIdentifiedBy(this.#root);
    const signedIdentity =
      (await person?.current()) ??
      (await identityKit.publish(await rootSigner(this.#keyring, this.#root, reading), { at: reading.at }));
    // why: the current identity version is recorded even when the store holds it, so that a notary
    // loaded later signs as that identity.
    return { output: signedIdentity, batch: batchWriting(signedIdentity, reading) };
  }
}
