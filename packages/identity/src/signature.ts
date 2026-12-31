import {
  type Blob,
  DataObject,
  type DataOf,
  encodeObject,
  type Implementation,
  type Link,
  Model,
  refuseObjectBytes,
  type TaggedObject,
} from "@estoc/object";
import { bytes, link, schema } from "@estoc/schema";
import { isSameKey, verify } from "./key/interface.ts";
import type { SignedIdentities, SignedIdentity } from "./signed-identity.ts";
import type { Signer } from "./signer.ts";
import { SigningText } from "./signing-text.ts";

/**
 * why: `signature` is bytes rather than the fields of one scheme's signature, so this schema does
 * not change for a scheme added later.
 */
export const signatureSchema = schema("Signature", {
  signedIdentity: link(),
  object: link(),
  signature: bytes(),
});

export type SignatureData = DataOf<typeof signatureSchema>;

/** must: who has to sign, in what role and by when are for the application that reads the object to check. */
export class Signature extends Model<typeof signatureSchema> {
  readonly signedIdentity: SignedIdentity;

  constructor(object: DataObject<typeof signatureSchema>, signedIdentity: SignedIdentity) {
    super(object);
    const { data } = object;
    if (data.signedIdentity.link !== signedIdentity.link) {
      throw new Error(`${object.link} does not link to ${signedIdentity.link} as its signed identity`);
    }
    const text = SigningText.fromObject(data.object.link, signedIdentity.link);
    if (!verify(signedIdentity.identity.root, text, data.signature)) {
      throw new Error(`the signature does not verify for ${data.object.link}`);
    }
    this.signedIdentity = signedIdentity;
  }

  get signedObject(): Link<unknown> {
    return this.object.data.object.link;
  }

  get signature(): Uint8Array {
    return this.object.data.signature;
  }
}

/**
 * must: whether the signature is honored depends on the identity versions a reader has seen,
 * which the caller checks apart from this.
 */
export class Signatures {
  readonly schema = signatureSchema;
  readonly implementation = {
    schema: signatureSchema,
    read: (signature: DataObject<typeof signatureSchema>) => this.verify(signature),
  } satisfies Implementation<Signature, typeof signatureSchema>;
  readonly #signedIdentities: SignedIdentities;

  constructor(signedIdentities: SignedIdentities) {
    this.#signedIdentities = signedIdentities;
  }

  async verify(signature: DataObject<typeof signatureSchema>): Promise<Signature> {
    const signedIdentity = await signature.readLinkedObject(signature.data.signedIdentity.link);
    return new Signature(signature, await this.#signedIdentities.read(signedIdentity));
  }

  read(object: TaggedObject): Promise<Signature> {
    return this.verify(new DataObject(object, this.schema));
  }

  async sign(object: Blob, signer: Signer, signedIdentity: SignedIdentity): Promise<Signature> {
    if (!isSameKey(signedIdentity.identity.root, signer.publicKey)) {
      throw new Error(`the signer's key is not the root of ${signedIdentity.identity.link}`);
    }
    // why: refused before the signer is asked, as what a wallet has signed is not taken back.
    refuseObjectBytes(object);
    const signature = await signer.sign(SigningText.fromObject(object.link, signedIdentity.link));
    const data = { signedIdentity: signedIdentity.object, object, signature };
    return new Signature(encodeObject(this.schema, data), signedIdentity);
  }
}
