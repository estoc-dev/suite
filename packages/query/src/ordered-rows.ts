import type { DataObject, Link, ValueMap } from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import { membersTold, type Rows } from "./collection.ts";
import type { OrderedRowData, orderedRowSchema } from "./ordering.ts";
import type { SnapshotReads } from "./queryable.ts";

export type IndexedRow = ValueMap & { readonly index: number };

export const rowsInIndexOrder = <F extends IndexedRow>(rows: readonly DataObject<F>[]): DataObject<F>[] =>
  rows.toSorted((one, other) => one.data.index - other.data.index);

export function rowsOrderedAs<F extends ValueMap>(
  orderedRows: readonly DataObject<DataOf<typeof orderedRowSchema>>[],
  rows: readonly DataObject<F>[],
): DataObject<F>[] {
  const rowsByLink = new Map<Link<unknown>, DataObject<F>>(rows.map((row) => [row.link, row]));
  return rowsInIndexOrder(orderedRows).map(({ data }) => {
    const row = rowsByLink.get(data.row.link);
    if (row === undefined) throw new Error(`the row at the index ${data.index} is ${data.row.link}, which is not read`);
    return row;
  });
}

/**
 * why: an ordered row holds the link of its row and none of the fields, so the rows are read as the
 * objects those links lead to, and put in the order of the indexes here.
 */
export async function rowsInOrderOf<F extends ValueMap>(
  reads: SnapshotReads,
  orderedRows: Rows<OrderedRowData<F>>,
): Promise<DataObject<F>[]> {
  if (orderedRows.query.ordering === undefined)
    throw new Error(`${membersTold(orderedRows)} are not those of one ordering`);
  return rowsOrderedAs(await reads.rowsOf(orderedRows), await reads.rowsOf(orderedRows.collectionLinkedAt("row")));
}
