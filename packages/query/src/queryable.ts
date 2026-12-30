import type { Closed, Collection } from "@estoc/collection";
import type { Blob, Link } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Store } from "@estoc/store";
import type { Bound } from "./bound.ts";
import type { Query } from "./queries.ts";

/**
 * - why: the arrivals come with what is read, so a collection made of another, as by leaving some roots out, is
 *   made to tell when its blobs arrived, and one that tells nothing of them says so itself.
 * - must: `readArrivals` gives, of each blob of the collection that it tells of, when the blob came to what gave the
 *   collection, and the same time whenever it is asked. It may tell of blobs that the collection does not hold,
 *   which a query does not read.
 */
export interface QueryInput extends Closed<Collection<Blob>> {
  readArrivals(): Promise<ReadonlyMap<Link<unknown>, UnixMilliseconds>>;
}

export interface InputReads {
  bind<Q extends Query>(query: Q): Bound<Q>;
}

export interface Queryable {
  /**
   * why: a queryable carries its store and stands for none, so a blob is written, or read outside a
   * snapshot, in one place, and a caller is handed either a store or this.
   */
  readonly store: Store;

  /**
   * must: the caller keeps the input and the store of the queryable readable while a query is read, and for as long
   * as links are followed from the members given.
   */
  readsOf(input: QueryInput): InputReads;
}
