import {
  type Blob,
  DataObject,
  type DataOf,
  digestOf,
  encodeObject,
  type Implementation,
  type Link,
  Model,
  type Reader,
  Reference,
  readObject,
  type TaggedObject,
} from "@estoc/object";
import { bytes, link, schema } from "@estoc/schema";
import { equalBytes } from "@noble/curves/utils.js";
import { concatBytes } from "@noble/hashes/utils.js";
import { isSameKey, verify } from "./key/interface.ts";
import type { Key } from "./key/keys.ts";
import type { SignedIdentities, SignedIdentity } from "./signed-identity.ts";
import type { Signer } from "./signer.ts";
import { SigningText } from "./signing-text.ts";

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
export class Signature extends Model<typeof signatureSchema> {
  readonly signedIdentity: SignedIdentity;
  readonly key: Key;

  constructor(object: DataObject<typeof signatureSchema>, signedIdentity: SignedIdentity) {
    super(object);
    const { data } = object;
    if (data.signedIdentity.link !== signedIdentity.link) {
      throw new Error(`${object.link} does not link to ${signedIdentity.link} as its signed identity`);
    }
    const keyDigest = data.signature.subarray(0, keyDigestLength);
    const key = signedIdentity.identity.signers.find(({ link }) => equalBytes(digestOf(link), keyDigest));
    const schemeSignature = data.signature.subarray(keyDigestLength);
    const text = SigningText.fromObject(data.object.link, signedIdentity.link);
    if (key === undefined || !verify(key, text, schemeSignature)) {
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
}

/**
 * must: whether the signature is still honored depends on the identity versions a reader has seen,
 * which the caller checks apart from this.
 */
export class Signatures {
  readonly schema = signatureSchema;
  readonly implementation = {
    schema: signatureSchema,
    read: (signature: DataObject<typeof signatureSchema>, scope?: Reader) => this.verify(signature, scope),
  } satisfies Implementation<Signature, typeof signatureSchema>;
  readonly #signedIdentities: SignedIdentities;

  constructor(signedIdentities: SignedIdentities) {
    this.#signedIdentities = signedIdentities;
  }

  async verify(signature: DataObject<typeof signatureSchema>, scope?: Reader): Promise<Signature> {
    const signedIdentity = await readObject(signature.data.signedIdentity, scope);
    return new Signature(signature, await this.#signedIdentities.read(signedIdentity, scope));
  }

  read(object: TaggedObject, scope?: Reader): Promise<Signature> {
    return this.verify(new DataObject(object, this.schema), scope);
  }

  async sign(object: Blob, signer: Signer, signedIdentity: SignedIdentity): Promise<Signature> {
    const key = signedIdentity.identity.signers.find((listed) => isSameKey(listed, signer.publicKey));
    if (key === undefined) throw new Error(`the signer's key does not sign for ${signedIdentity.identity.link}`);
    const signedObject = Reference.fromBlob(object);
    const schemeSignature = await signer.sign(SigningText.fromObject(signedObject.link, signedIdentity.link));
    const data = {
      signedIdentity: Reference.fromBlob(signedIdentity.object),
      object: signedObject,
      signature: concatBytes(digestOf(key.link), schemeSignature),
    };
    return new Signature(encodeObject(this.schema, data), signedIdentity);
  }
}
