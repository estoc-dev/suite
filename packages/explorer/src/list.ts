import type { Schema, ValueMap } from "@estoc/object";
import type { FieldNames, Store, UniformCollection } from "@estoc/store";
import type { Page } from "./calls.ts";

/** It is bound to no store: whoever reads a page says which store the page is of. */
export interface List {
  readonly name: string;
  readonly rowSchema: Schema;
  readonly order: readonly string[];
  page(store: Store, start: number, limit: number): Promise<Page>;
}

export function pageIn<T>(rows: readonly T[], start: number, limit: number): { start: number; rows: T[] } {
  const first = start < 0 ? Math.max(rows.length + start, 0) : Math.min(start, rows.length);
  return { start: first, rows: rows.slice(first, first + Math.max(limit, 0)) };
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
    async page(store, start, limit) {
      const rowsOfStore = collection.boundTo(await store.snapshot());
      const rows: Uint8Array[] = [];
      for await (const { bytes } of rowsOfStore.orderedBy(...order)) rows.push(bytes);
      const page = pageIn(rows, start, limit);
      return { start: page.start, rowCount: rows.length, blobCount: rowsOfStore.blobCount, rows: page.rows };
    },
  };
}
