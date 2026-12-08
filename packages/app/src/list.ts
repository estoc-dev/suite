import type { Collection, FieldNames, UniformCollection } from "@estoc/collection";
import type { Schema, ValueMap } from "@estoc/object";
import type { Store } from "@estoc/store";
import type { Page } from "./calls.ts";

export interface List<F extends ValueMap = ValueMap> {
  readonly name: string;
  readonly rowSchema: Schema<F>;
  readonly order: readonly string[];
  page(store: Store, snapshot: Collection, start: number, limit?: number): Promise<Page>;
}

export function stretchIn(count: number, start: number, limit = count): { start: number; count: number } {
  const first = start < 0 ? Math.max(count + start, 0) : Math.min(start, count);
  return { start: first, count: Math.max(limit, 0) };
}

export function listOf<F extends ValueMap>(
  collection: UniformCollection<F>,
  name: string,
  order: FieldNames<F>,
): List<F> {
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
