import { identityKit, type Signature } from "@estoc/identity";
import { type DataObject, type Link, type Reader, readObject, type SchemaObject, type ValueMap } from "@estoc/object";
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
   * why: asked of a reading each time, and not taken from an earlier acknowledgement, since the carrier
   * may have received after it an identity version that takes out the key.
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
  ): Promise<{ readonly signature: Signature; readonly object: DataObject<F> }> {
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
 * carrier holds it whatever it answers: its root signed it, which does not depend on the request.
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
