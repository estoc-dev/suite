import type { Bytes, TypedObject, ValueMap } from "@estoc/object";
import type { Snapshot } from "@estoc/store";
import type { Collection, Rows } from "./collection.ts";
import { rowsInOrderOf } from "./ordered-rows.ts";
import type { OrderedRowData } from "./ordering.ts";
import type { Queryable, SnapshotReads } from "./queryable.ts";

export class QueryableSnapshot {
  readonly blobCount: number;
  readonly #reads: SnapshotReads;

  constructor(queryable: Queryable, snapshot: Snapshot) {
    this.#reads = queryable.readsAt(snapshot);
    this.blobCount = snapshot.blobCount;
  }

  /** must: the order the rows come in is no part of what is read; ask for one with `orderedBy`, which gives each row its index. */
  rowsOf<F extends ValueMap>(rows: Rows<F>): Promise<TypedObject<F>[]> {
    return this.#reads.rowsOf(rows);
  }

  rowCountOf(collection: Collection<Bytes<unknown>>): Promise<number> {
    return this.#reads.rowCountOf(collection);
  }

  rowsInOrderOf<F extends ValueMap>(orderedRows: Rows<OrderedRowData<F>>): Promise<TypedObject<F>[]> {
    return rowsInOrderOf(this.#reads, orderedRows);
  }
}
