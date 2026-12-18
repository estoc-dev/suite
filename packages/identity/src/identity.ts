import { type Blob, type DataObject, encodeObject, type Link, LinkValue, type Reader } from "@estoc/object";
import { array, type DataOf, link, optional, schema, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";
import { distinctBlobsOf } from "./blobs.ts";
import type { Key, KeyObject } from "./key/interface.ts";
import type { Keys } from "./key/keys.ts";
import type { SignedIdentityObject } from "./signed-identity.ts";

export const identitySchema = schema("Identity", {
  prior: optional(link()),
  root: link(),
  agents: array(link()),
  at: unixMilliseconds(),
});

export type IdentityData = DataOf<typeof identitySchema>;

export class IdentityObject {
  readonly link: Link<unknown>;
  readonly identifier: Link<unknown>;
  readonly prior: SignedIdentityObject | undefined;
  readonly root: KeyObject;
  readonly agents: readonly KeyObject[];
  readonly at: UnixMilliseconds;
  readonly blobs: readonly Blob[];

  constructor(
    object: DataObject<IdentityData>,
    prior: SignedIdentityObject | undefined,
    root: KeyObject,
    agents: readonly KeyObject[],
  ) {
    if (prior !== undefined && prior.identity.root.link !== root.link) {
      throw new Error(`${object.link} has another root than ${prior.link}, which it follows`);
    }
    const { at } = object.data;
    if (prior !== undefined && at <= prior.identity.at) {
      throw new Error(`${object.link} is not later than ${prior.link}, which it follows`);
    }
    // why: an agent listed twice, or the root listed as one, would let one signature verify under two
    // indexes, as two signatures with two links.
    if (agents.some(({ link }) => link === root.link)) throw new Error(`${object.link} lists its root as an agent`);
    if (new Set(agents.map((agent) => agent.link)).size < agents.length) {
      throw new Error(`${object.link} lists an agent twice`);
    }
    // why: a signature names its signer by an index of one byte.
    if (agents.length > 255) throw new Error(`${object.link} lists more than 255 agents`);
    this.link = object.link;
    this.identifier = root.link;
    this.prior = prior;
    this.root = root;
    this.agents = agents;
    this.at = at;
    this.blobs = distinctBlobsOf(
      object,
      [root, ...agents, ...(prior === undefined ? [] : [prior])].flatMap(({ blobs }) => blobs),
    );
  }

  get signers(): readonly KeyObject[] {
    return [this.root, ...this.agents];
  }

  hasSigner(key: KeyObject): boolean {
    return this.signers.some(({ link }) => link === key.link);
  }
}

export interface IdentityContent {
  readonly prior?: SignedIdentityObject;
  readonly agents?: readonly Key[];
  readonly at?: UnixMilliseconds;
}

export class Identities {
  readonly schema = identitySchema;
  readonly #keys: Keys;

  constructor(keys: Keys) {
    this.#keys = keys;
  }

  encode(root: Key, { prior, agents = [], at = Date.now() }: IdentityContent = {}): IdentityObject {
    const rootKey = this.#keys.encode(root);
    const agentKeys = agents.map((agent) => this.#keys.encode(agent));
    const data: IdentityData = {
      ...(prior === undefined ? {} : { prior: new LinkValue(prior.link) }),
      root: new LinkValue(rootKey.link),
      agents: agentKeys.map(({ link }) => new LinkValue(link)),
      at,
    };
    return new IdentityObject(encodeObject(this.schema, data), prior, rootKey, agentKeys);
  }

  async read(
    object: DataObject<IdentityData>,
    prior: SignedIdentityObject | undefined,
    reader: Reader,
  ): Promise<IdentityObject> {
    if (object.schema.link !== this.schema.link) throw new Error(`an identity is written to ${this.schema.link}`);
    if (object.data.prior?.link !== prior?.link) throw new Error(`${object.link} does not follow ${prior?.link}`);
    const read = (key: LinkValue<unknown>) => this.#keys.read(key.link, reader);
    return new IdentityObject(
      object,
      prior,
      await read(object.data.root),
      await Promise.all(object.data.agents.map(read)),
    );
  }
}
