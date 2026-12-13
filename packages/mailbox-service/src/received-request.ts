import { identityKit, type Signature } from "@estoc/identity";
import { type Link, type Reader, readObject, type SchemaObject, type TypedObject, type ValueMap } from "@estoc/object";
import { peopleIn, ReceiveIdentityVersionTask } from "@estoc/people";
import type { Reading, Tasks } from "@estoc/task";
import { Refusal, reasonOf } from "./answer.ts";

class ReceivedRequest {
  readonly #signature: Signature;
  readonly #reader: Reader;

  constructor(signature: Signature, reader: Reader) {
    this.#signature = signature;
    this.#reader = reader;
  }

  /**
   * why: whether the signature is honored is asked of a reading and not answered where the request
   * is received. A reading that begins once the whole body has come in, however long the sender took
   * to send it, holds the identity version that the signature carries, and the answer is not taken
   * from an account or an earlier acknowledgement. So an agent its root removed is refused even when
   * they have an account, and even for a request that was acknowledged before.
   */
  async signatureHonoredIn(reading: Reading): Promise<Signature> {
    const { key, signedIdentity } = this.#signature;
    if (await peopleIn(reading).honors(this.#signature)) return this.#signature;
    throw new Refusal(
      403,
      `the signature by ${key.link} is not honored by the identity versions of ${signedIdentity.identity.identifier}`,
    );
  }

  async signedObjectHonoredIn<F extends ValueMap>(
    reading: Reading,
    schema: SchemaObject<F>,
  ): Promise<{ readonly signature: Signature; readonly object: TypedObject<F> }> {
    const signature = await this.signatureHonoredIn(reading);
    try {
      return { signature, object: await readObject(this.#reader, signature.object, schema) };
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
export async function receiveSignedRequest(
  link: Link<unknown>,
  reader: Reader,
  tasks: Tasks,
): Promise<ReceivedRequest> {
  let signature: Signature;
  try {
    signature = await identityKit.signatures.read(link, reader);
  } catch (error) {
    throw new Refusal(400, reasonOf(error));
  }
  await tasks.run(new ReceiveIdentityVersionTask(signature.signedIdentity));
  return new ReceivedRequest(signature, reader);
}
