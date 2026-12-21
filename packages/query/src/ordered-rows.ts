import type { DataObject, Link, SchemaObject } from "@estoc/object";
import type { IntegerItem } from "@estoc/schema";

import { membersTold, type Rows } from "./collection.ts";
import type { OrderedRowSchema } from "./ordering.ts";
import type { SnapshotReads } from "./queryable.ts";

export type IndexedRowSchema = SchemaObject<{
  readonly title: string;
  readonly fields: { readonly index: IntegerItem };
}>;

export const rowsInIndexOrder = <S extends IndexedRowSchema>(rows: readonly DataObject<S>[]): DataObject<S>[] =>
  rows.toSorted((one, other) => one.data.index - other.data.index);

export function rowsOrderedAs<S extends SchemaObject>(
  orderedRows: readonly DataObject<OrderedRowSchema>[],
  rows: readonly DataObject<S>[],
): DataObject<S>[] {
  const rowsByLink = new Map<Link<unknown>, DataObject<S>>(rows.map((row) => [row.link, row]));
  return rowsInIndexOrder(orderedRows).map(({ data }) => {
    const row = rowsByLink.get(data.row.link);
    if (row === undefined) throw new Error(`the row at the index ${data.index} is ${data.row.link}, which is not read`);
    return row;
  });
}

/**
 * why: the rows are read together as one collection and not each by the reference that an ordered row holds,
 * since a row that no store holds is found by a query of its collection, which would run once for each of them.
 */
export async function rowsInOrderOf<S extends SchemaObject>(
  reads: SnapshotReads,
  orderedRows: Rows<OrderedRowSchema<S>>,
): Promise<DataObject<S>[]> {
  if (orderedRows.query.ordering === undefined)
    throw new Error(`${membersTold(orderedRows)} are not those of one ordering`);
  return rowsOrderedAs(await reads.rowsOf(orderedRows), await reads.rowsOf(orderedRows.collectionLinkedAt("row")));
}
