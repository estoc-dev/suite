import type { EncodedObject, ValueMap } from "@estoc/object";
import type { Snapshot } from "@estoc/store";
import type { OrderedRowData } from "./expression.ts";
import { rowsInOrderOf } from "./ordered-rows.ts";
import type { Queryable } from "./queryable.ts";
import type { Rows } from "./rows.ts";

export class QueryableSnapshot {
  readonly #queryable: Queryable;
  readonly #snapshot: Snapshot;

  constructor(queryable: Queryable, snapshot: Snapshot) {
    if (!snapshot.isOf(queryable.store))
      throw new Error("the snapshot is of another store than the one the queryable reads");
    this.#queryable = queryable;
    this.#snapshot = snapshot;
  }

  get blobCount(): number {
    return this.#snapshot.blobCount;
  }

  /** must: the order the rows come in is no part of what is read; ask for one with `orderedBy`, which gives each row its index. */
  rowsOf<F extends ValueMap>(rows: Rows<F>): Promise<EncodedObject<F>[]> {
    return this.#queryable.rowsOf(this.#snapshot, rows);
  }

  rowCountOf<F extends ValueMap>(rows: Rows<F>): Promise<number> {
    return this.#queryable.rowCountOf(this.#snapshot, rows);
  }

  rowsInOrderOf<F extends ValueMap>(orderedRows: Rows<OrderedRowData<F>>): Promise<EncodedObject<F>[]> {
    return rowsInOrderOf(this.#queryable, this.#snapshot, orderedRows);
  }
}
