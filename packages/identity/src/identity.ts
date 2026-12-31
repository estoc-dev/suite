import { type DataObject, type DataOf, type DataWithTargetsOf, encodeObject, type Link, Model } from "@estoc/object";
import { link, optional, schema, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";
import type { PublicKey } from "./key/interface.ts";
import type { Key, Keys } from "./key/keys.ts";
import type { SignedIdentity } from "./signed-identity.ts";

export const identitySchema = schema("Identity", {
  prior: optional(link()),
  root: link(),
  at: unixMilliseconds(),
});

export type IdentityData = DataOf<typeof identitySchema>;

export class Identity extends Model<typeof identitySchema> {
  readonly prior: SignedIdentity | undefined;
  readonly root: Key;

  constructor(object: DataObject<typeof identitySchema>, prior: SignedIdentity | undefined, root: Key) {
    super(object);
    const { data } = object;
    if (data.prior?.link !== prior?.link) throw new Error(`${object.link} does not follow ${prior?.link}`);
    if (data.root.link !== root.link) throw new Error(`${object.link} does not link to ${root.link} as its root`);
    if (prior !== undefined && prior.identity.root.link !== root.link) {
      throw new Error(`${object.link} has another root than ${prior.link}, which it follows`);
    }
    if (prior !== undefined && data.at <= prior.identity.at) {
      throw new Error(`${object.link} is not later than ${prior.link}, which it follows`);
    }
    this.prior = prior;
    this.root = root;
  }

  get identifier(): Link<unknown> {
    return this.root.link;
  }

  get at(): UnixMilliseconds {
    return this.object.data.at;
  }
}

export interface IdentityContent {
  readonly prior?: SignedIdentity;
  readonly at: UnixMilliseconds;
}

export class Identities {
  readonly schema = identitySchema;
  readonly #keys: Keys;

  constructor(keys: Keys) {
    this.#keys = keys;
  }

  encode(root: PublicKey, { prior, at }: IdentityContent): Identity {
    const rootKey = this.#keys.encode(root);
    const data: DataWithTargetsOf<typeof identitySchema> = {
      ...(prior === undefined ? {} : { prior: prior.object }),
      root: rootKey.object,
      at,
    };
    return new Identity(encodeObject(this.schema, data), prior, rootKey);
  }

  async read(object: DataObject<typeof identitySchema>, prior: SignedIdentity | undefined): Promise<Identity> {
    return new Identity(object, prior, await this.#keys.read(await object.readLinkedObject(object.data.root.link)));
  }
}
