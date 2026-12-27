import type { Snapshot, Store } from "@estoc/store";
import type { Bound } from "./bound.ts";
import type { Query } from "./queries.ts";

export interface SnapshotReads {
  bind<Q extends Query>(query: Q): Bound<Q>;
}

export interface Queryable {
  /**
   * why: a queryable carries its store and stands for none, so a blob is written, or read outside a
   * snapshot, in one place, and a caller is handed either a store or this.
   */
  readonly store: Store;

  readsAt(snapshot: Snapshot): SnapshotReads;
}
