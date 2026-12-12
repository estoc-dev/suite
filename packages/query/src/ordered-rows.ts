import type { EncodedObject, Link, ValueMap } from "@estoc/object";
import type { OrderedRowData } from "./ordering.ts";
import type { SnapshotReads } from "./queryable.ts";
import type { Rows } from "./rows.ts";

export type IndexedRow = ValueMap & { readonly index: number };

export const rowsInIndexOrder = <F extends IndexedRow>(rows: readonly EncodedObject<F>[]): EncodedObject<F>[] =>
  rows.toSorted((one, other) => one.data.index - other.data.index);

export function rowsOrderedAs<F extends ValueMap>(
  orderedRows: readonly EncodedObject<OrderedRowData<F>>[],
  rows: readonly EncodedObject<F>[],
): EncodedObject<F>[] {
  const rowsByLink = new Map<Link<unknown>, EncodedObject<F>>(rows.map((row) => [row.link, row]));
  return rowsInIndexOrder(orderedRows).map(({ data }) => {
    const row = rowsByLink.get(data.row.link);
    if (row === undefined) throw new Error(`the row at the index ${data.index} is ${data.row.link}, which is not read`);
    return row;
  });
}

function rowsOrderedIn<F extends ValueMap>(orderedRows: Rows<OrderedRowData<F>>): Rows<F> {
  const { ordering, rowSchema } = orderedRows.expression;
  if (ordering === undefined) throw new Error(`rows of ${rowSchema.title} are not those of one ordering`);
  // why: the compiler is told what an ordered row links to, and the expression is asked which schema that is.
  return orderedRows.linksAt("row").rowsOf(ordering.rows.rowSchema) as Rows<ValueMap> as Rows<F>;
}

/**
 * why: an ordered row holds the link of its row and none of the fields, so the rows are read as the
 * objects those links lead to, and put in the order of the indexes here.
 */
export async function rowsInOrderOf<F extends ValueMap>(
  reads: SnapshotReads,
  orderedRows: Rows<OrderedRowData<F>>,
): Promise<EncodedObject<F>[]> {
  const rows = rowsOrderedIn(orderedRows);
  return rowsOrderedAs(await reads.rowsOf(orderedRows), await reads.rowsOf(rows));
}
