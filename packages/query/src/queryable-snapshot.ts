import type { Closed, Collection } from "@estoc/collection";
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

  constructor(queryable: Queryable, snapshot: Snapshot) {
    this.#reads = queryable.readsAt(snapshot);
    this.revision = snapshot.revision;
  }

  /** must: the order the rows come in is no part of what is read; ask for one with `orderedBy`, which gives each row its index. */
  rowsOf<S extends SchemaObject>(rows: Rows<S>): Promise<Closed<Collection<DataObject<S>>>> {
    return this.#reads.rowsOf(rows);
  }

  rowCountOf(collection: Blobs): Promise<number> {
    return this.#reads.rowCountOf(collection);
  }

  async rowsInOrderOf<S extends SchemaObject>(orderedRows: Rows<OrderedRowSchema<S>>): Promise<DataObject<S>[]> {
    const { ordering } = orderedRows.query;
    if (ordering === undefined) throw new Error(`${membersTold(orderedRows)} are not those of one ordering`);
    const { members } = await (await this.#reads.rowsOf(orderedRows)).readRoots();
    const rowsInOrder = rowsInIndexOrder([...members.values()]);
    const rowsOrdered = await valuesAt(
      rowsInOrder.map(({ data }) => data.row),
      async (reference) => new DataObject(await readObject(reference), ordering.rows.rowSchema),
    );
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the rows are of the schema of those that the ordering orders, which the types take for `S` or for a schema that fits it.
    return rowsOrdered as DataObject<S>[];
  }
}
