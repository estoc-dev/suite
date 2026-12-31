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
import { verify } from "./key/interface.ts";
import type { Key, Keys } from "./key/keys.ts";
import type { Signer } from "./signer.ts";
import { SigningText } from "./signing-text.ts";

/**
 * why: `signature` is bytes rather than the fields of one scheme's signature, so this schema does
 * not change for a scheme added later.
 */
export const signatureSchema = schema("Signature", {
  key: link(),
  object: link(),
  signature: bytes(),
});

export type SignatureData = DataOf<typeof signatureSchema>;

/** must: who has to sign, in what role and by when are for the application that reads the object to check. */
export class Signature extends Model<typeof signatureSchema> {
  readonly key: Key;

  constructor(object: DataObject<typeof signatureSchema>, key: Key) {
    super(object);
    const { data } = object;
    if (data.key.link !== key.link) throw new Error(`${object.link} does not link to ${key.link} as its key`);
    if (!verify(key, new SigningText(data.object.link), data.signature)) {
      throw new Error(`the signature does not verify for ${data.object.link}`);
    }
    this.key = key;
  }

  get signedObject(): Link<unknown> {
    return this.object.data.object.link;
  }

  get signature(): Uint8Array {
    return this.object.data.signature;
  }
}

export class Signatures {
  readonly schema = signatureSchema;
  readonly implementation = {
    schema: signatureSchema,
    read: (signature: DataObject<typeof signatureSchema>) => this.verify(signature),
  } satisfies Implementation<Signature, typeof signatureSchema>;
  readonly #keys: Keys;

  constructor(keys: Keys) {
    this.#keys = keys;
  }

  async verify(signature: DataObject<typeof signatureSchema>): Promise<Signature> {
    return new Signature(signature, await this.#keys.read(await signature.readLinkedObject(signature.data.key.link)));
  }

  read(object: TaggedObject): Promise<Signature> {
    return this.verify(new DataObject(object, this.schema));
  }

  async sign(object: Blob, signer: Signer): Promise<Signature> {
    const key = this.#keys.encode(signer.publicKey);
    // why: refused before the signer is asked, as what a wallet has signed is not taken back.
    refuseObjectBytes(object);
    const signature = await signer.sign(new SigningText(object.link));
    return new Signature(encodeObject(this.schema, { key: key.object, object, signature }), key);
  }
}
