import type { TypedObject, ValueMap } from "@estoc/object";
import type { Snapshot, Store } from "@estoc/store";
import type { Blobs, Rows } from "./collection.ts";

export interface SnapshotReads {
  rowsOf<F extends ValueMap>(rows: Rows<F>): Promise<TypedObject<F>[]>;

  rowCountOf(collection: Blobs): Promise<number>;
}

export interface Queryable {
  /**
   * why: a queryable carries its store and stands for none, so a blob is written, or read outside a
   * snapshot, in one place, and a caller is handed either a store or this.
   */
  readonly store: Store;

  readsAt(snapshot: Snapshot): SnapshotReads;
}
