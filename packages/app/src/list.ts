import type { EncodedObject, SchemaObject, ValueMap } from "@estoc/object";
import type { OrderingField, QueryableSnapshot, Rows } from "@estoc/query";

export interface RowPage<F extends ValueMap = ValueMap> {
  readonly start: number;
  readonly rowCount: number;
  readonly blobCount: number;
  readonly rows: readonly EncodedObject<F>[];
}

export interface List<F extends ValueMap = ValueMap> {
  readonly name: string;
  readonly rowSchema: SchemaObject<F>;
  /** must: the rows of a page go by the first of these fields, and by each other where those before it are equal. */
  readonly order: readonly OrderingField[];
  page(snapshot: QueryableSnapshot, start: number, limit?: number): Promise<RowPage<F>>;
}

function stretchIn(count: number, start: number, limit = count): { start: number; count: number } {
  const first = start < 0 ? Math.max(count + start, 0) : Math.min(start, count);
  return { start: first, count: Math.max(limit, 0) };
}

/** why: the end is no further than the count, as a limit added to the start may be no integer that a range takes. */
export function indexRangeIn(count: number, start: number, limit?: number): { start: number; end: number } {
  const stretch = stretchIn(count, start, limit);
  return { start: stretch.start, end: Math.min(stretch.start + stretch.count, count) };
}

export function listOf<F extends ValueMap>(
  rows: Rows<F>,
  name: string,
  order: readonly OrderingField<keyof F & string>[],
): List<F> {
  return {
    name,
    rowSchema: rows.rowSchema,
    order,
    async page(snapshot, start, limit) {
      const rowCount = await snapshot.rowCountOf(rows);
      const range = indexRangeIn(rowCount, start, limit);
      const pageRows = await snapshot.rowsInOrderOf(
        rows.orderedBy(...order).rowsWithin("index", range.start, range.end),
      );
      return { start: range.start, rowCount, blobCount: snapshot.blobCount, rows: pageRows };
    },
  };
}
