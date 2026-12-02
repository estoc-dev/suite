import {
  digestOf,
  type EncodedObject,
  encodeObject,
  type Implementation,
  type Link,
  LinkValue,
  type Reader,
  readObject,
} from "@estoc/object";
import { bytes, type DataOf, link, schema } from "@estoc/schema";
import { LRUCache } from "lru-cache";
import { distinctBlobsOf } from "./blobs.ts";
import { signerOf, signingFunction } from "./identity.ts";
import type { KeyObject } from "./key/interface.ts";
import type { SignedIdentities, SignedIdentityObject } from "./signed-identity.ts";
import type { Signer } from "./signer.ts";

/**
 * `signature` holds bytes, and the schema says no more of them: the schema of the identity says
 * which key signs and how the bytes are laid out, so this schema does not change for a scheme added
 * later.
 */
export const signatureSchema = schema("Signature", {
  signedIdentity: link(),
  object: link<never>(),
  signature: bytes(),
});

export type SignatureData = DataOf<typeof signatureSchema>;

/**
 * Who has to sign, in what role and by when are for the application that reads the object to
 * decide.
 */
export interface Signature {
  readonly link: Link<unknown>;
  readonly signedIdentity: SignedIdentityObject;
  readonly key: KeyObject;
  readonly object: Link<never>;
  readonly signature: Uint8Array;
  readonly blobs: readonly Uint8Array[];
}

/**
 * A signature is verified by the identity version it carries alone, so what is read depends on the
 * signature and its closure, and an index can read by it. A signature that has read is kept by its
 * link. A reader that gives it again is asked for no blob of its closure but itself, which is in
 * `blobs`, and it is not verified again. Reading it does not need the object it signs. Whether the
 * signature is still honored depends on the identity versions a reader has seen, which are not read
 * here.
 */
export class Signatures {
  readonly schema = signatureSchema;
  readonly implementation: Implementation<Signature, SignatureData> = {
    schema: signatureSchema,
    read: (signature, reader) => this.verify(signature, reader),
  };
  readonly #signedIdentities: SignedIdentities;
  /**
   * Apart from the signed identities kept, so that signatures read once, as requests to a server
   * mostly are, do not push out the signed identities every signature reads.
   */
  readonly #cache = new LRUCache<Link<unknown>, Signature>({ max: 10_000 });

  constructor(signedIdentities: SignedIdentities) {
    this.#signedIdentities = signedIdentities;
  }

  async verify(signature: EncodedObject<SignatureData>, reader: Reader): Promise<Signature> {
    const kept = this.#cache.get(signature.link);
    if (kept !== undefined) return kept;
    if (signature.schema.link !== this.schema.link) throw new Error(`a signature is written to ${this.schema.link}`);
    const signedIdentity = await this.#signedIdentities.read(signature.data.signedIdentity.link, reader);
    return this.#signatureOf(signature, signedIdentity);
  }

  async read(link: Link<unknown>, reader: Reader): Promise<Signature> {
    return this.verify(await readObject(reader, link, this.schema), reader);
  }

  async sign(
    object: { readonly link: Link<unknown> },
    signer: Signer,
    signedIdentity: SignedIdentityObject,
  ): Promise<Signature> {
    const sign = signingFunction(signedIdentity.identity, signer);
    if (sign === undefined) throw new Error(`the signer's key does not sign for ${signedIdentity.identity.link}`);
    const data = {
      signedIdentity: new LinkValue(signedIdentity.link),
      object: new LinkValue(object.link as Link<never>),
      signature: await sign(digestOf(object.link), digestOf(signedIdentity.link)),
    };
    return this.#signatureOf(encodeObject(this.schema, data), signedIdentity);
  }

  #signatureOf(signature: EncodedObject<SignatureData>, signedIdentity: SignedIdentityObject): Signature {
    const object = signature.data.object.link;
    const value = signature.data.signature;
    const key = signerOf(signedIdentity.identity, digestOf(object), value, digestOf(signedIdentity.link));
    if (key === undefined) throw new Error(`the signature does not verify for ${object}`);
    const verifiedSignature = {
      link: signature.link,
      signedIdentity,
      key,
      object,
      signature: value,
      blobs: distinctBlobsOf(signature, signedIdentity.blobs),
    };
    this.#cache.set(signature.link, verifiedSignature);
    return verifiedSignature;
  }
}
