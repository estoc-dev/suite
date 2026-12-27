import { DataObject, readObject, type SchemaObject } from "@estoc/object";
import type { Snapshot } from "@estoc/store";
import type { Bound } from "./bound.ts";
import { rowsInIndexOrder } from "./ordered-rows.ts";
import type { OrderedRowSchema } from "./ordering.ts";
import { membersTold, type Query, type RowQuery } from "./queries.ts";
import { valuesAt } from "./query-at.ts";
import type { Queryable, SnapshotReads } from "./queryable.ts";

export class QueryableSnapshot {
  readonly revision: number;
  readonly #reads: SnapshotReads;

  constructor(queryable: Queryable, snapshot: Snapshot) {
    this.#reads = queryable.readsAt(snapshot);
    this.revision = snapshot.revision;
  }

  bind<Q extends Query>(query: Q): Bound<Q> {
    return this.#reads.bind(query);
  }

  async rowsInOrderOf<S extends SchemaObject>(orderedRows: RowQuery<OrderedRowSchema<S>>): Promise<DataObject<S>[]> {
    const { ordering } = orderedRows.node;
    if (ordering === undefined) throw new Error(`${membersTold(orderedRows)} are not those of one ordering`);
    const { members } = await this.bind(orderedRows).readRoots();
    const rowsInOrder = rowsInIndexOrder([...members.values()]);
    const rowsOrdered = await valuesAt(
      rowsInOrder.map(({ data }) => data.row),
      async (reference) => new DataObject(await readObject(reference), ordering.rows.rowSchema),
    );
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the rows are of the schema of those that the ordering orders, which the types take for `S` or for a schema that fits it.
    return rowsOrdered as DataObject<S>[];
  }
}
