import { DataObject, readObject, type SchemaObject } from "@estoc/object";
import type { IntegerItem } from "@estoc/schema";

import { membersTold, type Rows } from "./collection.ts";
import { valuesAt } from "./collection-at.ts";
import type { OrderedRowSchema } from "./ordering.ts";
import type { SnapshotReads } from "./queryable.ts";

export type IndexedRowSchema = SchemaObject<{
  readonly title: string;
  readonly fields: { readonly index: IntegerItem };
}>;

export const rowsInIndexOrder = <S extends IndexedRowSchema>(rows: readonly DataObject<S>[]): DataObject<S>[] =>
  rows.toSorted((one, other) => one.data.index - other.data.index);

export async function rowsInOrderOf<S extends SchemaObject>(
  reads: SnapshotReads,
  orderedRows: Rows<OrderedRowSchema<S>>,
): Promise<DataObject<S>[]> {
  if (orderedRows.query.ordering === undefined)
    throw new Error(`${membersTold(orderedRows)} are not those of one ordering`);
  const { rowSchema } = orderedRows.collectionLinkedAt("row");
  const rowsInOrder = rowsInIndexOrder(await reads.rowsOf(orderedRows));
  return valuesAt(
    rowsInOrder.map(({ data }) => data.row),
    async (reference) => new DataObject(await readObject(reference), rowSchema),
  );
}
