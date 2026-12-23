import { DataObject, readObject, type SchemaObject } from "@estoc/object";
import type { Snapshot } from "@estoc/store";
import { type Blobs, membersTold, type Rows } from "./collection.ts";
import { valuesAt } from "./collection-at.ts";
import { rowsInIndexOrder } from "./ordered-rows.ts";
import type { OrderedRowSchema } from "./ordering.ts";
import type { Queryable, SnapshotReads } from "./queryable.ts";

export class QueryableSnapshot {
  readonly revision: number;
  readonly #reads: SnapshotReads;
  readonly #snapshot: Snapshot;

  constructor(queryable: Queryable, snapshot: Snapshot) {
    this.#reads = queryable.readsAt(snapshot);
    this.#snapshot = snapshot;
    this.revision = snapshot.revision;
  }

  /** must: the order the rows come in is no part of what is read; ask for one with `orderedBy`, which gives each row its index. */
  rowsOf<S extends SchemaObject>(rows: Rows<S>): Promise<DataObject<S>[]> {
    return this.#reads.rowsOf(rows);
  }

  rowCountOf(collection: Blobs): Promise<number> {
    return this.#reads.rowCountOf(collection);
  }

  async rowsInOrderOf<S extends SchemaObject>(orderedRows: Rows<OrderedRowSchema<S>>): Promise<DataObject<S>[]> {
    if (orderedRows.query.ordering === undefined)
      throw new Error(`${membersTold(orderedRows)} are not those of one ordering`);
    const { rowSchema } = orderedRows.collectionLinkedAt("row");
    const rowsInOrder = rowsInIndexOrder(await this.#reads.rowsOf(orderedRows));
    return valuesAt(
      rowsInOrder.map(({ data }) => data.row),
      async (reference) => new DataObject(await readObject(reference, this.#snapshot), rowSchema),
    );
  }
}
