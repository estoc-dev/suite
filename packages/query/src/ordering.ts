import type { EncodedObject, LinkValue, SchemaObject, ValueMap } from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { fieldOf, sharedRowSchema } from "./row-fields.ts";

/**
 * why: one schema for the rows of every ordering, as for the rows of every join. Which rows are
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
class RowsOrderedBy<F extends ValueMap = ValueMap> extends DeclaredRows<F> {
  readonly of = "rowsOrderedBy";
  readonly rows: RowsExpression;
  readonly rowSchema: SchemaObject<F>;
  readonly by: readonly OrderingField[];

  constructor(rowSchema: SchemaObject<F>, rows: RowsExpression, by: readonly OrderingField[]) {
    super([rows]);
    this.rowSchema = rowSchema;
    this.rows = rows;
    this.by = by;
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    return field === "row" ? this.rows : undefined;
  }

  override get ordering(): RowsOrderedBy {
    return this;
  }
}

export type { RowsOrderedBy };

export function rowsOrderedBy<F extends ValueMap>(
  rows: RowsExpression<F>,
  by: readonly OrderingField[],
): RowsOrderedBy<OrderedRowData<F>> {
  for (const { field } of by) fieldOf(rows.rowSchema, field);
  return new RowsOrderedBy(sharedRowSchema(orderedRowSchema), rows, by);
}
