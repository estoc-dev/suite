import { type Blob, type DataObject, encodeObject, type Link, LinkValue, Model, type Reader } from "@estoc/object";
import { array, type DataOf, link, optional, schema, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";
import { distinctBlobsOf } from "./blobs.ts";
import type { PublicKey } from "./key/interface.ts";
import type { Key, Keys } from "./key/keys.ts";
import type { SignedIdentityObject } from "./signed-identity.ts";

export const identitySchema = schema("Identity", {
  prior: optional(link()),
  root: link(),
  agents: array(link()),
  at: unixMilliseconds(),
});

export type IdentityData = DataOf<typeof identitySchema>;

export class Identity extends Model<IdentityData> {
  readonly prior: SignedIdentityObject | undefined;
  readonly root: Key;
  readonly agents: readonly Key[];

  constructor(
    object: DataObject<IdentityData>,
    prior: SignedIdentityObject | undefined,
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

  get blobs(): readonly Blob[] {
    const parts = [this.root, ...this.agents, ...(this.prior === undefined ? [] : [this.prior])];
    return distinctBlobsOf(
      this.object,
      parts.flatMap(({ blobs }) => blobs),
    );
  }

  hasSigner(key: Key): boolean {
    return this.signers.some(({ link }) => link === key.link);
  }
}

export interface IdentityContent {
  readonly prior?: SignedIdentityObject;
  readonly agents?: readonly PublicKey[];
  readonly at?: UnixMilliseconds;
}

export class Identities {
  readonly schema = identitySchema;
  readonly #keys: Keys;

  constructor(keys: Keys) {
    this.#keys = keys;
  }

  encode(root: PublicKey, { prior, agents = [], at = Date.now() }: IdentityContent = {}): Identity {
    const rootKey = this.#keys.encode(root);
    const agentKeys = agents.map((agent) => this.#keys.encode(agent));
    const data: IdentityData = {
      ...(prior === undefined ? {} : { prior: new LinkValue(prior.link) }),
      root: new LinkValue(rootKey.link),
      agents: agentKeys.map(({ link }) => new LinkValue(link)),
      at,
    };
    return new Identity(encodeObject(this.schema, data), prior, rootKey, agentKeys);
  }

  async read(
    object: DataObject<IdentityData>,
    prior: SignedIdentityObject | undefined,
    reader: Reader,
  ): Promise<Identity> {
    if (object.schema.link !== this.schema.link) throw new Error(`an identity is written to ${this.schema.link}`);
    const read = (key: LinkValue<unknown>) => this.#keys.read(key.link, reader);
    return new Identity(object, prior, await read(object.data.root), await Promise.all(object.data.agents.map(read)));
  }
}
