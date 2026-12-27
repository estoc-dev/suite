import type { Closed, Collection } from "@estoc/collection";
import type { Blob } from "@estoc/object";
import type { Snapshot, Store } from "@estoc/store";
import type { Bound } from "./bound.ts";
import type { Query } from "./queries.ts";

export interface InputReads {
  bind<Q extends Query>(query: Q): Bound<Q>;
}

export interface Queryable {
  /**
   * why: a queryable carries its store and stands for none, so a blob is written, or read outside a
   * snapshot, in one place, and a caller is handed either a store or this.
   */
  readonly store: Store;

  readsAt(snapshot: Snapshot): InputReads;

  /**
   * must: the caller keeps the input readable while a query is read, and for as long as links are followed from
   * the members given.
   */
  readsOf(input: Closed<Collection<Blob>>): InputReads;
}
