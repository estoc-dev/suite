import {
  type Blob,
  type DataObject,
  digestOf,
  encodeObject,
  type Implementation,
  type Link,
  LinkValue,
  Model,
  type Reader,
  readObject,
} from "@estoc/object";
import { bytes, type DataOf, link, schema } from "@estoc/schema";
import { equalBytes } from "@noble/curves/utils.js";
import { concatBytes } from "@noble/hashes/utils.js";
import { distinctBlobsOf } from "./blobs.ts";
import { isSameKey, verify } from "./key/interface.ts";
import type { Key } from "./key/keys.ts";
import type { SignedIdentities, SignedIdentity } from "./signed-identity.ts";
import type { Signer } from "./signer.ts";

/**
 * - why: `signature` is bytes rather than the fields of one scheme's signature, so this schema does
 *   not change for a scheme added later.
 * - why: the schema has no link to the signing key. The fields say which identity signs which object;
 *   which of its keys signed is part of how the bytes verify.
 */
export const signatureSchema = schema("Signature", {
  signedIdentity: link(),
  object: link(),
  signature: bytes(),
});

export type SignatureData = DataOf<typeof signatureSchema>;

const keyDigestLength = 32;

/** must: who has to sign, in what role and by when are for the application that reads the object to check. */
export class Signature extends Model<SignatureData> {
  readonly signedIdentity: SignedIdentity;
  readonly key: Key;

  constructor(object: DataObject<SignatureData>, signedIdentity: SignedIdentity) {
    super(object);
    const { data } = object;
    if (data.signedIdentity.link !== signedIdentity.link) {
      throw new Error(`${object.link} does not link to ${signedIdentity.link} as its signed identity`);
    }
    const keyDigest = data.signature.subarray(0, keyDigestLength);
    const key = signedIdentity.identity.signers.find(({ link }) => equalBytes(digestOf(link), keyDigest));
    const schemeSignature = data.signature.subarray(keyDigestLength);
    if (key === undefined || !verify(key, digestOf(data.object.link), schemeSignature, digestOf(signedIdentity.link))) {
      throw new Error(`the signature does not verify for ${data.object.link}`);
    }
    this.signedIdentity = signedIdentity;
    this.key = key;
  }

  get signedObject(): Link<unknown> {
    return this.object.data.object.link;
  }

  get signature(): Uint8Array {
    return this.object.data.signature;
  }

  get blobs(): readonly Blob[] {
    return distinctBlobsOf(this.object, this.signedIdentity.blobs);
  }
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
    return new Signature(signature, await this.#signedIdentities.read(signature.data.signedIdentity.link, reader));
  }

  async read(link: Link<unknown>, reader: Reader): Promise<Signature> {
    return this.verify(await readObject(reader, link, this.schema), reader);
  }

  async sign(
    object: { readonly link: Link<unknown> },
    signer: Signer,
    signedIdentity: SignedIdentity,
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
    return new Signature(encodeObject(this.schema, data), signedIdentity);
  }
}
