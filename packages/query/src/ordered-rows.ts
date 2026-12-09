import type { EncodedObject, Link, ValueMap } from "@estoc/object";
import type { Snapshot } from "@estoc/store";
import { type OrderedRowData, rowsLinkedAt } from "./expression.ts";
import type { Queryable } from "./queryable.ts";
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
  const rowsLinked = rowsLinkedAt(orderedRows.expression, "row");
  if (rowsLinked === undefined) throw new Error("nothing tells which rows these ordered rows are of");
  // why: the compiler is told what an ordered row links to, and the expression is asked which schema that is.
  return orderedRows.linksAt("row").rowsOf(rowsLinked.rowSchema) as Rows<ValueMap> as Rows<F>;
}

/**
 * why: an ordered row holds the link of its row and none of the fields, so the rows are read as the
 * objects those links lead to, and put in the order of the indexes here.
 */
export async function rowsInOrderOf<F extends ValueMap>(
  queryable: Queryable,
  snapshot: Snapshot,
  orderedRows: Rows<OrderedRowData<F>>,
): Promise<EncodedObject<F>[]> {
  const rows = rowsOrderedIn(orderedRows);
  return rowsOrderedAs(await queryable.rowsOf(snapshot, orderedRows), await queryable.rowsOf(snapshot, rows));
}
