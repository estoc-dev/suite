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
import type { Identities, Identity, identitySchema } from "./identity.ts";
import { verify } from "./key/interface.ts";
import type { Signer } from "./signer.ts";
import { SigningText } from "./signing-text.ts";

/**
 * why: `signature` is bytes rather than the fields of one scheme's signature, so this schema does
 * not change for a scheme added later.
 */
export const signatureSchema = schema("Signature", {
  identity: link<DataObject<typeof identitySchema>>(),
  object: link(),
  signature: bytes(),
});

export type SignatureData = DataOf<typeof signatureSchema>;

/** must: who has to sign, in what role and by when are for the application that reads the object to check. */
export class Signature extends Model<typeof signatureSchema> {
  readonly identity: Identity;

  constructor(object: DataObject<typeof signatureSchema>, identity: Identity) {
    super(object);
    const { data } = object;
    if (data.identity.link !== identity.link) {
      throw new Error(`${object.link} does not link to ${identity.link} as its identity`);
    }
    if (!verify(identity.key, new SigningText(data.object.link), data.signature)) {
      throw new Error(`the signature does not verify for ${data.object.link}`);
    }
    this.identity = identity;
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
  readonly #identities: Identities;

  constructor(identities: Identities) {
    this.#identities = identities;
  }

  async verify(signature: DataObject<typeof signatureSchema>): Promise<Signature> {
    const identity = await signature.readLinkedObject(signature.data.identity.link);
    return new Signature(signature, await this.#identities.read(identity));
  }

  read(object: TaggedObject): Promise<Signature> {
    return this.verify(new DataObject(object, this.schema));
  }

  async sign(object: Blob, signer: Signer): Promise<Signature> {
    // why: an object or a key that no Signature can be written with is refused before the signer is asked, as
    // what a wallet has signed is not taken back.
    refuseObjectBytes(object);
    const identity = this.#identities.encode(signer.publicKey);
    const signature = await signer.sign(new SigningText(object.link));
    return new Signature(encodeObject(this.schema, { identity: identity.object, object, signature }), identity);
  }
}
