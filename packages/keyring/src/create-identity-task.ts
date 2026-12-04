import type { CurveScheme, IdentityKit, SignedIdentityObject } from "@estoc/identity";
import { joinedBatch, type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/store";

export class CreateIdentityTask implements Task<SignedIdentityObject> {
  readonly #kit: IdentityKit;
  readonly #scheme: CurveScheme;

  constructor(kit: IdentityKit, scheme: CurveScheme) {
    this.#kit = kit;
    this.#scheme = scheme;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<SignedIdentityObject>> {
    const root = this.#kit.secretKeys.encode(this.#scheme, this.#scheme.curve.randomSecretKey());
    const signedIdentity = await this.#kit.publish(root.signer, { at });
    return {
      output: signedIdentity,
      batch: joinedBatch(
        { statements: [root.link], blobs: root.blobs },
        { roots: [signedIdentity.link], blobs: signedIdentity.blobs },
        writtenObjectsOf([signedIdentity.link], at),
      ),
    };
  }
}
