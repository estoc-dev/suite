import type { FieldNames, Source } from "@estoc/collection";
import type { Schema, ValueMap } from "@estoc/object";
import { ascending, type Rows } from "@estoc/query";
import type { Store } from "@estoc/store";
import type { Page } from "./calls.ts";

export interface List<F extends ValueMap = ValueMap> {
  readonly name: string;
  readonly rowSchema: Schema<F>;
  readonly order: readonly string[];
  page(store: Store, snapshot: Source, start: number, limit?: number): Promise<Page>;
}

export function stretchIn(count: number, start: number, limit = count): { start: number; count: number } {
  const first = start < 0 ? Math.max(count + start, 0) : Math.min(start, count);
  return { start: first, count: Math.max(limit, 0) };
}

/** why: the end is no further than the count, as a limit added to the start may be no integer that a range takes. */
export function indexRangeIn(count: number, start: number, limit?: number): { start: number; end: number } {
  const stretch = stretchIn(count, start, limit);
  return { start: stretch.start, end: Math.min(stretch.start + stretch.count, count) };
}

export function listOf<F extends ValueMap>(rows: Rows<F>, name: string, order: FieldNames<F>): List<F> {
  return {
    name,
    rowSchema: rows.rowSchema,
    order,
    async page(_store, snapshot, start, limit) {
      const rowCount = await snapshot.memberCountOf(rows);
      const range = indexRangeIn(rowCount, start, limit);
      const shown = await snapshot.rowsInOrderOf(
        rows.orderedBy(...order.map(ascending)).rowsWithin("index", range.start, range.end),
      );
      return { start: range.start, rowCount, blobCount: snapshot.blobCount, rows: shown.map(({ bytes }) => bytes) };
    },
  };
}
