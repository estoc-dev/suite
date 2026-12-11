import type { EncodedObject, ValueMap } from "@estoc/object";
import type { Snapshot, Store } from "@estoc/store";
import type { Rows } from "./rows.ts";

export interface SnapshotReads {
  /** must: the order the rows come in is no part of what is read; ask for one with `orderedBy`, which gives each row its index. */
  rowsOf<F extends ValueMap>(rows: Rows<F>): Promise<EncodedObject<F>[]>;

  rowCountOf<F extends ValueMap>(rows: Rows<F>): Promise<number>;
}

export interface Queryable {
  /**
   * why: a queryable carries its store and stands for none, so a blob is written, or read outside a
   * snapshot, in one place, and a caller is handed either a store or this.
   */
  readonly store: Store;

  readsAt(snapshot: Snapshot): SnapshotReads;
}
