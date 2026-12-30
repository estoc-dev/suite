import type { Blob, Link, Scope, TaggedObject } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Snapshot } from "@estoc/store";

export type Clock = () => UnixMilliseconds;

export interface Reading extends Pick<QueryableSnapshot, "bind" | "rowsInOrderOf"> {
  readonly scope: Scope;
  readName(): Promise<Link<unknown>>;
  get(link: Link<unknown>): Promise<Blob | undefined>;
  readObject(link: Link<unknown>): Promise<TaggedObject>;
}

export class StoreReading extends QueryableSnapshot implements Reading {
  readonly scope: Scope;
  readonly #blobs: Snapshot;

  constructor(queryable: Queryable, blobs: Snapshot) {
    super(queryable, blobs);
    this.scope = blobs.scope;
    this.#blobs = blobs;
  }

  readName(): Promise<Link<unknown>> {
    return this.#blobs.readName();
  }

  get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#blobs.get(link);
  }

  readObject(link: Link<unknown>): Promise<TaggedObject> {
    return this.#blobs.readObject(link);
  }
}
