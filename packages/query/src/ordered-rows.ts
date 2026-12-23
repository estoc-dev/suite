import type { DataObject, SchemaObject } from "@estoc/object";
import type { IntegerItem } from "@estoc/schema";

export type IndexedRowSchema = SchemaObject<{
  readonly title: string;
  readonly fields: { readonly index: IntegerItem };
}>;

export const rowsInIndexOrder = <S extends IndexedRowSchema>(rows: readonly DataObject<S>[]): DataObject<S>[] =>
  rows.toSorted((one, other) => one.data.index - other.data.index);
