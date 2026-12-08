import { type CurveScheme, identityKit, type SignedIdentityObject } from "@estoc/identity";
import { joinedBatch } from "@estoc/store";
import { type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/task";

export class CreateIdentityTask implements Task<SignedIdentityObject> {
  readonly #scheme: CurveScheme;

  constructor(scheme: CurveScheme) {
    this.#scheme = scheme;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<SignedIdentityObject>> {
    const root = identityKit.secretKeys.generate(this.#scheme);
    const signedIdentity = await identityKit.publish(root.signer, { at });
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
