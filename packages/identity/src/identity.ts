import { DataObject, type DataOf, encodeObject, type Link, Model, type TaggedObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { type PublicKey, verify } from "./key/interface.ts";
import type { Key, Keys } from "./key/keys.ts";
import { SigningText } from "./signing-text.ts";

/**
 * - why: the key is the one field, as the link of an Identity is what everyone else names someone by. What
 *   changes, such as a name or a device, would give the same someone another link, so it is said in an
 *   object of its own that links to the Identity.
 * - why: it is made without a signature, as it says nothing of who holds the key. A signature made as the
 *   identity shows that its signer does.
 */
export const identitySchema = schema("Identity", { key: link() });

export type IdentityData = DataOf<typeof identitySchema>;

export class Identity extends Model<typeof identitySchema> {
  readonly key: Key;

  constructor(object: DataObject<typeof identitySchema>, key: Key) {
    super(object);
    if (object.data.key.link !== key.link) throw new Error(`${object.link} does not link to ${key.link} as its key`);
    this.key = key;
  }

  hasSigned(object: Link<unknown>, signature: Uint8Array): boolean {
    return verify(this.key, new SigningText(object), signature);
  }
}

export class Identities {
  readonly schema = identitySchema;
  readonly #keys: Keys;

  constructor(keys: Keys) {
    this.#keys = keys;
  }

  encode(publicKey: PublicKey): Identity {
    const key = this.#keys.encode(publicKey);
    return new Identity(encodeObject(this.schema, { key: key.object }), key);
  }

  async read(object: TaggedObject): Promise<Identity> {
    const identity = new DataObject(object, this.schema);
    return new Identity(identity, await this.#keys.read(await identity.readLinkedObject(identity.data.key.link)));
  }
}
