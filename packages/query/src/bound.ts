import { type Closed, type Collection, readClosedCollection } from "@estoc/collection";
import type { Blob, Link } from "@estoc/object";
import type { MemberOf, Query } from "./queries.ts";

interface RootReads<Q extends Query> {
  readonly readRoots: () => Promise<Collection<MemberOf<Q>>>;
  readonly readRootCount: () => Promise<number>;
}

/**
 * why: the blobs are read from the roots where they are asked for, and not as the roots are read, so that a blob that
 * one root links to and that is not read keeps no caller from the other roots.
 */
export class Bound<Q extends Query> implements Closed<Collection<MemberOf<Q>>> {
  readonly query: Q;
  readonly #reads: RootReads<Q>;

  constructor(query: Q, reads: RootReads<Q>) {
    this.query = query;
    this.#reads = reads;
  }

  /** must: the order the roots come in is no part of what is read; ask for one with `orderedBy`, which gives each row its index. */
  readRoots(): Promise<Collection<MemberOf<Q>>> {
    return this.#reads.readRoots();
  }

  readRootCount(): Promise<number> {
    return this.#reads.readRootCount();
  }

  async readBlobs(): Promise<Collection<Blob>> {
    return (await readClosedCollection(await this.readRoots())).readBlobs();
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    return (await this.readBlobs()).members.get(link);
  }
}
