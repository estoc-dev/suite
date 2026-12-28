import { type Closed, type Collection, computeCollectionName, readClosedCollection } from "@estoc/collection";
import { type Blob, type Link, Scope } from "@estoc/object";
import type { MemberOf, Query } from "./queries.ts";

interface RootReads<Q extends Query> {
  readonly readRoots: () => Promise<Collection<MemberOf<Q>>>;
  readonly readRootCount: () => Promise<number>;
}

/**
 * why: the blobs are read from the roots where they are asked for, and not as the roots are read, so that what reads
 * the roots need not follow their links.
 */
export class Bound<Q extends Query> implements Closed<Collection<MemberOf<Q>>> {
  readonly query: Q;
  readonly scope = new Scope((link) => this.get(link));
  readonly #reads: RootReads<Q>;

  constructor(query: Q, reads: RootReads<Q>) {
    this.query = query;
    this.#reads = reads;
  }

  async readName(): Promise<Link<unknown>> {
    return computeCollectionName(Array.from(await this.readRoots(), ({ link }) => link));
  }

  /** must: rely on no order of the roots given. */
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
    return (await this.readBlobs()).get(link);
  }
}
