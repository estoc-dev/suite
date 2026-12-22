import { type CurveScheme, identityKit, type SignedIdentity } from "@estoc/identity";
import { joinedBatch } from "@estoc/store";
import { type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/task";

export class CreateIdentityTask implements Task<SignedIdentity> {
  readonly #scheme: CurveScheme;

  constructor(scheme: CurveScheme) {
    this.#scheme = scheme;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<SignedIdentity>> {
    const root = identityKit.secretKeys.generate(this.#scheme);
    const identity = identityKit.identities.encode(root.key, { at });
    const signedIdentity = await identityKit.signedIdentities.sign(identity, root.signer);
    return {
      output: signedIdentity,
      batch: joinedBatch(
        { statements: [root.object] },
        { roots: [signedIdentity.object] },
        writtenObjectsOf([signedIdentity.object], at),
      ),
    };
  }
}
