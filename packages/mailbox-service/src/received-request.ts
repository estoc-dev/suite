import { type Bundle, decodeBundle } from "@estoc/bundle";
import { identityKit, type Signature } from "@estoc/identity";
import { type EncodedObject, readObject, type Schema, type ValueMap } from "@estoc/object";
import { peopleIn, ReceiveIdentityVersionTask } from "@estoc/people";
import type { Reading, Tasks } from "@estoc/store";
import { Refusal, reasonOf } from "./answer.ts";

type SignedRequest = {
  readonly signature: Signature;
  readonly bundle: Bundle;
};

class ReceivedRequest {
  readonly #signedRequest: SignedRequest;

  constructor(signedRequest: SignedRequest) {
    this.#signedRequest = signedRequest;
  }

  /**
   * why: whether the signature is honored is asked of a reading and not answered where the request
   * is received. A reading that begins once the whole body has come in, however long the sender took
   * to send it, holds the identity version that the signature carries, and the answer is not taken
   * from an account or an earlier acknowledgement. So an agent its root removed is refused even when
   * they have an account, and even for a request that was acknowledged before.
   */
  async signedRequestHonoredIn(reading: Reading): Promise<SignedRequest> {
    const { key, signedIdentity } = this.#signedRequest.signature;
    if (await peopleIn(reading).honors(this.#signedRequest.signature)) return this.#signedRequest;
    throw new Refusal(
      403,
      `the signature by ${key.link} is not honored by the identity versions of ${signedIdentity.identity.identifier}`,
    );
  }

  async signedObjectHonoredIn<F extends ValueMap>(
    reading: Reading,
    schema: Schema<F>,
  ): Promise<SignedRequest & { readonly object: EncodedObject<F> }> {
    const signedRequest = await this.signedRequestHonoredIn(reading);
    try {
      const object = await readObject(signedRequest.bundle, signedRequest.signature.object, schema);
      return { ...signedRequest, object };
    } catch (error) {
      throw new Refusal(400, reasonOf(error));
    }
  }
}

export type { ReceivedRequest };

/**
 * why: the identity version that the signature carries is received in a task of its own, and the
 * service holds it whatever it answers: its root signed it, which does not depend on the request.
 */
export async function receiveSignedRequest(file: Uint8Array, tasks: Tasks): Promise<ReceivedRequest> {
  let bundle: Bundle;
  let signature: Signature;
  try {
    bundle = decodeBundle(file);
    signature = await identityKit.signatures.read(bundle.link, bundle);
  } catch (error) {
    throw new Refusal(400, reasonOf(error));
  }
  await tasks.run(new ReceiveIdentityVersionTask(signature.signedIdentity));
  return new ReceivedRequest({ signature, bundle });
}
