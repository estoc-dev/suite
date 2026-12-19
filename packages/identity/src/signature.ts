import {
  type Blob,
  type DataObject,
  digestOf,
  encodeObject,
  type Implementation,
  type Link,
  LinkValue,
  type Reader,
  readObject,
} from "@estoc/object";
import { bytes, type DataOf, link, schema } from "@estoc/schema";
import { equalBytes } from "@noble/curves/utils.js";
import { concatBytes } from "@noble/hashes/utils.js";
import { distinctBlobsOf } from "./blobs.ts";
import { isSameKey, type KeyObject, verify } from "./key/interface.ts";
import type { SignedIdentities, SignedIdentityObject } from "./signed-identity.ts";
import type { Signer } from "./signer.ts";

/**
 * - why: `signature` is bytes rather than the fields of one scheme's signature, so this schema does
 *   not change for a scheme added later.
 * - why: the bytes begin with the digest of the signing key's link, and the schema has no link to
 *   the key. The fields say which identity signs which object; which of its keys signed is part of
 *   how the bytes verify.
 */
export const signatureSchema = schema("Signature", {
  signedIdentity: link(),
  object: link(),
  signature: bytes(),
});

export type SignatureData = DataOf<typeof signatureSchema>;

const keyDigestLength = 32;

/** must: who has to sign, in what role and by when are for the application that reads the object to check. */
export interface Signature {
  readonly link: Link<DataObject<SignatureData>>;
  readonly signedIdentity: SignedIdentityObject;
  readonly key: KeyObject;
  readonly object: Link<unknown>;
  readonly signature: Uint8Array;
  readonly blobs: readonly Blob[];
}

/**
 * must: whether the signature is still honored depends on the identity versions a reader has seen,
 * which the caller checks apart from this.
 */
export class Signatures {
  readonly schema = signatureSchema;
  readonly implementation: Implementation<Signature, SignatureData> = {
    schema: signatureSchema,
    read: (signature, reader) => this.verify(signature, reader),
  };
  readonly #signedIdentities: SignedIdentities;

  constructor(signedIdentities: SignedIdentities) {
    this.#signedIdentities = signedIdentities;
  }

  async verify(signature: DataObject<SignatureData>, reader: Reader): Promise<Signature> {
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
    const key = signedIdentity.identity.signers.find((listed) => isSameKey(listed, signer.publicKey));
    if (key === undefined) throw new Error(`the signer's key does not sign for ${signedIdentity.identity.link}`);
    const data = {
      signedIdentity: new LinkValue(signedIdentity.link),
      object: new LinkValue(object.link),
      signature: concatBytes(
        digestOf(key.link),
        await signer.sign(digestOf(object.link), digestOf(signedIdentity.link)),
      ),
    };
    return this.#signatureOf(encodeObject(this.schema, data), signedIdentity);
  }

  #signatureOf(signature: DataObject<SignatureData>, signedIdentity: SignedIdentityObject): Signature {
    const object = signature.data.object.link;
    const value = signature.data.signature;
    const keyDigest = value.subarray(0, keyDigestLength);
    const key = signedIdentity.identity.signers.find(({ link }) => equalBytes(digestOf(link), keyDigest));
    const ofScheme = value.subarray(keyDigestLength);
    if (key === undefined || !verify(key, digestOf(object), ofScheme, digestOf(signedIdentity.link))) {
      throw new Error(`the signature does not verify for ${object}`);
    }
    return {
      link: signature.link,
      signedIdentity,
      key,
      object,
      signature: value,
      blobs: distinctBlobsOf(signature, signedIdentity.blobs),
    };
  }
}
