import {
  type DataObject,
  type DataOf,
  type DataWithTargetsOf,
  encodeObject,
  type Link,
  type LinkValue,
  Model,
} from "@estoc/object";
import { array, link, optional, schema, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";
import type { PublicKey } from "./key/interface.ts";
import type { Key, Keys } from "./key/keys.ts";
import type { SignedIdentity } from "./signed-identity.ts";

export const identitySchema = schema("Identity", {
  prior: optional(link()),
  root: link(),
  agents: array(link()),
  at: unixMilliseconds(),
});

export type IdentityData = DataOf<typeof identitySchema>;

export class Identity extends Model<typeof identitySchema> {
  readonly prior: SignedIdentity | undefined;
  readonly root: Key;
  readonly agents: readonly Key[];

  constructor(
    object: DataObject<typeof identitySchema>,
    prior: SignedIdentity | undefined,
    root: Key,
    agents: readonly Key[],
  ) {
    super(object);
    const { data } = object;
    if (data.prior?.link !== prior?.link) throw new Error(`${object.link} does not follow ${prior?.link}`);
    if (data.root.link !== root.link) throw new Error(`${object.link} does not link to ${root.link} as its root`);
    if (data.agents.length !== agents.length || agents.some(({ link }, index) => link !== data.agents[index]?.link)) {
      throw new Error(`${object.link} links to other agents than it is given`);
    }
    if (prior !== undefined && prior.identity.root.link !== root.link) {
      throw new Error(`${object.link} has another root than ${prior.link}, which it follows`);
    }
    if (prior !== undefined && data.at <= prior.identity.at) {
      throw new Error(`${object.link} is not later than ${prior.link}, which it follows`);
    }
    this.prior = prior;
    this.root = root;
    this.agents = agents;
  }

  get identifier(): Link<unknown> {
    return this.root.link;
  }

  get at(): UnixMilliseconds {
    return this.object.data.at;
  }

  get signers(): readonly Key[] {
    return [this.root, ...this.agents];
  }

  hasSigner(key: Key): boolean {
    return this.signers.some(({ link }) => link === key.link);
  }
}

export interface IdentityContent {
  readonly prior?: SignedIdentity;
  readonly agents?: readonly PublicKey[];
  readonly at: UnixMilliseconds;
}

export class Identities {
  readonly schema = identitySchema;
  readonly #keys: Keys;

  constructor(keys: Keys) {
    this.#keys = keys;
  }

  encode(root: PublicKey, { prior, agents = [], at }: IdentityContent): Identity {
    const rootKey = this.#keys.encode(root);
    const agentKeys = agents.map((agent) => this.#keys.encode(agent));
    const data: DataWithTargetsOf<typeof identitySchema> = {
      ...(prior === undefined ? {} : { prior: prior.object }),
      root: rootKey.object,
      agents: agentKeys.map(({ object }) => object),
      at,
    };
    return new Identity(encodeObject(this.schema, data), prior, rootKey, agentKeys);
  }

  async read(object: DataObject<typeof identitySchema>, prior: SignedIdentity | undefined): Promise<Identity> {
    const read = async ({ link }: LinkValue) => this.#keys.read(await object.readLinkedObject(link));
    // why: one at a time, so that no key is still read once the reading of another has failed.
    return new Identity(object, prior, await read(object.data.root), await Array.fromAsync(object.data.agents, read));
  }
}
