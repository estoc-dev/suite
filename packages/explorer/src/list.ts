import type { Schema, ValueMap } from "@estoc/object";
import type { Collection, FieldNames, Store, UniformCollection } from "@estoc/store";
import type { Page } from "./calls.ts";

/** It is bound to no store: whoever reads a page gives the store, and the snapshot of it that the page is of. */
export interface List {
  readonly name: string;
  readonly rowSchema: Schema;
  readonly order: readonly string[];
  page(store: Store, snapshot: Collection, start: number, limit: number): Promise<Page>;
}

/** Where a page asked from `start` begins among `count` of something: a start below zero counts from their end. */
export function stretchIn(count: number, start: number, limit: number): { start: number; count: number } {
  const first = start < 0 ? Math.max(count + start, 0) : Math.min(start, count);
  return { start: first, count: Math.max(limit, 0) };
}

export function listOfRows<F extends ValueMap>(
  collection: UniformCollection<F>,
  name: string,
  order: FieldNames<F>,
): List {
  return {
    name,
    rowSchema: collection.rowSchema,
    order,
    async page(_store, snapshot, start, limit) {
      const rows = collection.boundTo(snapshot);
      const rowCount = await rows.memberCount();
      const stretch = stretchIn(rowCount, start, limit);
      const shown = await rows.orderedBy(...order).rowsFrom(stretch.start, stretch.count);
      return { start: stretch.start, rowCount, blobCount: rows.blobCount, rows: shown.map(({ bytes }) => bytes) };
    },
  };
}
