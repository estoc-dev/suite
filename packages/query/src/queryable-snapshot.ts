import type { EncodedObject, ValueMap } from "@estoc/object";
import type { Snapshot } from "@estoc/store";
import type { OrderedRowData } from "./expression.ts";
import { rowsInOrderOf } from "./ordered-rows.ts";
import type { Queryable, SnapshotReads } from "./queryable.ts";
import type { Rows } from "./rows.ts";

export class QueryableSnapshot {
  readonly blobCount: number;
  readonly #reads: SnapshotReads;

  constructor(queryable: Queryable, snapshot: Snapshot) {
    this.#reads = queryable.readsAt(snapshot);
    this.blobCount = snapshot.blobCount;
  }

  /** must: the order the rows come in is no part of what is read; ask for one with `orderedBy`, which gives each row its index. */
  rowsOf<F extends ValueMap>(rows: Rows<F>): Promise<EncodedObject<F>[]> {
    return this.#reads.rowsOf(rows);
  }

  rowCountOf<F extends ValueMap>(rows: Rows<F>): Promise<number> {
    return this.#reads.rowCountOf(rows);
  }

  rowsInOrderOf<F extends ValueMap>(orderedRows: Rows<OrderedRowData<F>>): Promise<EncodedObject<F>[]> {
    return rowsInOrderOf(this.#reads, orderedRows);
  }
}
