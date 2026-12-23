import {
  DataObject,
  type DataOf,
  encodeObject,
  type Implementation,
  Model,
  type Reader,
  Reference,
  readObject,
  type TaggedObject,
} from "@estoc/object";
import { bytes, link, schema } from "@estoc/schema";
import type { Identities, Identity } from "./identity.ts";
import { isSameKey, verify } from "./key/interface.ts";
import type { Signer } from "./signer.ts";
import { SigningText } from "./signing-text.ts";

export const signedIdentitySchema = schema("Signed Identity", {
  identity: link(),
  signature: bytes(),
});

export type SignedIdentityData = DataOf<typeof signedIdentitySchema>;

export class SignedIdentity extends Model<typeof signedIdentitySchema> {
  readonly identity: Identity;

  constructor(object: DataObject<typeof signedIdentitySchema>, identity: Identity) {
    super(object);
    const { data } = object;
    if (data.identity.link !== identity.link) {
      throw new Error(`${object.link} does not link to ${identity.link} as its identity`);
    }
    if (!verify(identity.root, SigningText.fromIdentity(identity.link), data.signature)) {
      throw new Error(`the root of ${identity.link} did not sign ${object.link}`);
    }
    this.identity = identity;
  }

  get signature(): Uint8Array {
    return this.object.data.signature;
  }
}

export class SignedIdentities {
  readonly schema = signedIdentitySchema;
  readonly implementation = {
    schema: signedIdentitySchema,
    read: (object: DataObject<typeof signedIdentitySchema>, scope?: Reader) => this.verify(object, scope),
  } satisfies Implementation<SignedIdentity, typeof signedIdentitySchema>;
  readonly #identities: Identities;

  constructor(identities: Identities) {
    this.#identities = identities;
  }

  async verify(object: DataObject<typeof signedIdentitySchema>, scope?: Reader): Promise<SignedIdentity> {
    const identity = new DataObject(await readObject(object.data.identity, scope), this.#identities.schema);
    const prior =
      identity.data.prior === undefined
        ? undefined
        : await this.read(await readObject(identity.data.prior, scope), scope);
    return new SignedIdentity(object, await this.#identities.read(identity, prior, scope));
  }

  read(object: TaggedObject, scope?: Reader): Promise<SignedIdentity> {
    return this.verify(new DataObject(object, this.schema), scope);
  }

  async sign(identity: Identity, root: Signer): Promise<SignedIdentity> {
    if (!isSameKey(identity.root, root.publicKey)) {
      throw new Error(`the signer's key is not the root of ${identity.link}`);
    }
    const signature = await root.sign(SigningText.fromIdentity(identity.link));
    const data = { identity: Reference.fromBlob(identity.object), signature };
    return new SignedIdentity(encodeObject(this.schema, data), identity);
  }
}
