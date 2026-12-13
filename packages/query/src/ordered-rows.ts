import type { Link, TypedObject, ValueMap } from "@estoc/object";
import type { Rows } from "./collection.ts";
import { membersTold } from "./members.ts";
import type { OrderedRowData } from "./ordering.ts";
import type { SnapshotReads } from "./queryable.ts";

export type IndexedRow = ValueMap & { readonly index: number };

export const rowsInIndexOrder = <F extends IndexedRow>(rows: readonly TypedObject<F>[]): TypedObject<F>[] =>
  rows.toSorted((one, other) => one.data.index - other.data.index);

export function rowsOrderedAs<F extends ValueMap>(
  orderedRows: readonly TypedObject<OrderedRowData<F>>[],
  rows: readonly TypedObject<F>[],
): TypedObject<F>[] {
  const rowsByLink = new Map<Link<unknown>, TypedObject<F>>(rows.map((row) => [row.link, row]));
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
): Promise<TypedObject<F>[]> {
  const { ordering, members } = orderedRows.expression;
  if (ordering === undefined) throw new Error(`${membersTold(members)} are not those of one ordering`);
  return rowsOrderedAs(await reads.rowsOf(orderedRows), await reads.rowsOf(orderedRows.rowsLinkedAt("row")));
}
