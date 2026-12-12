import type { EncodedObject, LinkValue, SchemaObject, ValueMap } from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import { fieldOf } from "./row-fields.ts";
import type { RowsGiven } from "./rows-given.ts";

/**
 * why: one schema for the rows of every ordering, as for the entries of every join. Which rows are
 * put in order is told by the expression and by the types.
 */
export const orderedRowSchema = schema("Ordered Row", { index: integer(), row: link() });

export type OrderedRowData<F extends ValueMap = ValueMap> = {
  readonly index: number;
  readonly row: LinkValue<EncodedObject<F>>;
};

export interface OrderingField<N extends string = string> {
  readonly field: N;
  readonly direction: "ascending" | "descending";
}

export const ascending = <N extends string>(field: N): OrderingField<N> => ({ field, direction: "ascending" });

export const descending = <N extends string>(field: N): OrderingField<N> => ({ field, direction: "descending" });

/**
 * - why: the order is held by the rows it gives, each under `index`, and not by the place a row is read
 *   at, so what reads a part of the order compares that field as any other.
 * - must: which value goes first is the queryable's to tell, and it puts the rows in one order each time
 *   it reads a snapshot, also those that hold the same under each field of `by`.
 */
export interface RowsOrderedBy<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOrderedBy";
  readonly rows: R;
  readonly by: readonly OrderingField[];
}

// why: the compiler is told which rows are put in order, and the one schema of ordered rows does not say.
const orderedRowSchemaOf = <F extends ValueMap>(): SchemaObject<OrderedRowData<F>> =>
  orderedRowSchema as SchemaObject<ValueMap> as SchemaObject<OrderedRowData<F>>;

export function rowsOrderedBy<F extends ValueMap, R extends RowsGiven<F>>(
  rows: R & RowsGiven<F>,
  by: readonly OrderingField[],
): RowsOrderedBy<R, OrderedRowData<F>> {
  for (const { field } of by) fieldOf(rows.rowSchema, field);
  return { of: "rowsOrderedBy", rowSchema: orderedRowSchemaOf(), rows, by };
}
