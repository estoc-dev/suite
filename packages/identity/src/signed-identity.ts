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
import { distinctBlobsOf } from "./blobs.ts";
import type { Identities, Identity, IdentityContent } from "./identity.ts";
import { verify } from "./key/interface.ts";
import type { Signer } from "./signer.ts";

export const signedIdentitySchema = schema("Signed Identity", {
  identity: link(),
  signature: bytes(),
});

export type SignedIdentityData = DataOf<typeof signedIdentitySchema>;

export class SignedIdentity extends Model<SignedIdentityData> {
  readonly identity: Identity;

  constructor(object: DataObject<SignedIdentityData>, identity: Identity) {
    super(object);
    const { data } = object;
    if (data.identity.link !== identity.link) {
      throw new Error(`${object.link} does not link to ${identity.link} as its identity`);
    }
    if (!verify(identity.root, digestOf(identity.link), data.signature)) {
      throw new Error(`the root of ${identity.link} did not sign ${object.link}`);
    }
    this.identity = identity;
  }

  get signature(): Uint8Array {
    return this.object.data.signature;
  }

  get blobs(): readonly Blob[] {
    return distinctBlobsOf(this.object, this.identity.blobs);
  }
}

export class SignedIdentities {
  readonly schema = signedIdentitySchema;
  readonly implementation: Implementation<SignedIdentity, SignedIdentityData> = {
    schema: signedIdentitySchema,
    read: (object, reader) => this.verify(object, reader),
  };
  readonly #identities: Identities;

  constructor(identities: Identities) {
    this.#identities = identities;
  }

  async verify(object: DataObject<SignedIdentityData>, reader: Reader): Promise<SignedIdentity> {
    if (object.schema.link !== this.schema.link) throw new Error(`a signed identity is written to ${this.schema.link}`);
    const identity = await readObject(reader, object.data.identity.link, this.#identities.schema);
    const prior = identity.data.prior === undefined ? undefined : await this.read(identity.data.prior.link, reader);
    return new SignedIdentity(object, await this.#identities.read(identity, prior, reader));
  }

  async read(link: Link<unknown>, reader: Reader): Promise<SignedIdentity> {
    return this.verify(await readObject(reader, link, this.schema), reader);
  }

  async sign(root: Signer, content?: IdentityContent): Promise<SignedIdentity> {
    const identity = this.#identities.encode(root.publicKey, content);
    const signature = await root.sign(digestOf(identity.link));
    const data = { identity: new LinkValue(identity.link), signature };
    return new SignedIdentity(encodeObject(this.schema, data), identity);
  }
}
