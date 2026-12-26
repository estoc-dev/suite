import type { Closed, Collection } from "@estoc/collection";
import type { DataObject, SchemaObject } from "@estoc/object";
import type { Snapshot, Store } from "@estoc/store";
import type { Blobs, Rows } from "./collection.ts";

export interface SnapshotReads {
  rowsOf<S extends SchemaObject>(rows: Rows<S>): Promise<Closed<Collection<DataObject<S>>>>;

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
