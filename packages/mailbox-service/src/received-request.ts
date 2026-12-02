import type { Bundle } from "@estoc/bundle";
import type { Signature } from "@estoc/identity";
import { type EncodedObject, readObject, type Schema, type ValueMap } from "@estoc/object";
import { peopleIn } from "@estoc/people";
import type { Reading } from "@estoc/store";
import { answer, reasonOf } from "./answer.ts";

type SignedRequest = {
  readonly signature: Signature;
  readonly bundle: Bundle;
};

export class ReceivedRequest {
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
  async signedRequestHonoredIn(reading: Reading): Promise<SignedRequest | Response> {
    const { key, signedIdentity } = this.#signedRequest.signature;
    if (await peopleIn(reading).honors(this.#signedRequest.signature)) return this.#signedRequest;
    return answer(
      403,
      `the signature by ${key.link} is not honored by the identity versions of ${signedIdentity.identity.identifier}`,
    );
  }

  async signedObjectHonoredIn<F extends ValueMap>(
    reading: Reading,
    schema: Schema<F>,
  ): Promise<(SignedRequest & { readonly object: EncodedObject<F> }) | Response> {
    const signedRequest = await this.signedRequestHonoredIn(reading);
    if (signedRequest instanceof Response) return signedRequest;
    try {
      const object = await readObject(signedRequest.bundle, signedRequest.signature.object, schema);
      return { ...signedRequest, object };
    } catch (error) {
      return answer(400, reasonOf(error));
    }
  }
}
