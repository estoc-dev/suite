import { encodeObject, type LinkValue, type TypedObject, type ValueMap } from "@estoc/object";
import { array, type DataOf, integer, link, schema, string } from "@estoc/schema";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { kindOf, LinkedObjects, linkTo, type VariantOf } from "./linked-objects.ts";
import { rowMembersOf, rowSchemaOf } from "./members.ts";
import { fieldOf } from "./row-fields.ts";

/**
 * why: one schema for the rows of every ordering, as for the rows of every join. Which rows are
 * put in order is told by the expression and by the types.
 */
export const orderedRowSchema = schema("Ordered Row", { index: integer(), row: link() });

export type OrderedRowData<F extends ValueMap = ValueMap> = {
  readonly index: number;
  readonly row: LinkValue<TypedObject<F>>;
};

export interface OrderingField<N extends string = string> {
  readonly field: N;
  readonly direction: "ascending" | "descending";
}

export const ascending = <N extends string>(field: N): OrderingField<N> => ({ field, direction: "ascending" });

export const descending = <N extends string>(field: N): OrderingField<N> => ({ field, direction: "descending" });

const directedFieldSchemas = {
  ascending: schema("Ascending Field", { field: string() }),
  descending: schema("Descending Field", { field: string() }),
};

export type DirectedField = VariantOf<typeof directedFieldSchemas>;

const rowsOrderedByKind = schema("Rows Ordered By", { rows: link(), by: array(link()) });

/**
 * - why: the order is held by the rows it gives, each under `index`, and not by the place a row is read
 *   at, so what reads a part of the order compares that field as any other.
 * - must: which value goes first is the queryable's to tell, and it puts the rows in one order each time
 *   it reads a snapshot, also those that hold the same under each field of `by`.
 */
class RowsOrderedBy extends DeclaredRows<DataOf<typeof rowsOrderedByKind>> {
  readonly of = "rowsOrderedBy";
  readonly rows: RowsExpression;
  readonly members = rowMembersOf(orderedRowSchema);
  readonly by: readonly DirectedField[];

  constructor(rows: RowsExpression, by: readonly DirectedField[]) {
    super(
      encodeObject(rowsOrderedByKind, { rows: linkTo(rows.object), by: by.map(({ object }) => linkTo(object)) }),
      new LinkedObjects(
        [rows],
        by.map(({ object }) => object),
      ),
    );
    this.rows = rows;
    this.by = by;
    const rowSchema = rowSchemaOf(rows.members);
    for (const directedField of this.by) fieldOf(rowSchema, directedField.object.data.field);
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    return field === "row" ? this.rows : undefined;
  }

  override get ordering(): RowsOrderedBy {
    return this;
  }
}

export type { RowsOrderedBy };

export const kindsOfOrderedRows = {
  rowsOrderedBy: kindOf(
    rowsOrderedByKind,
    ({ data }, linked) =>
      new RowsOrderedBy(
        linked.rowsAt(data.rows),
        data.by.map((directedField) => linked.variantAt(directedField, directedFieldSchemas)),
      ),
    Object.values(directedFieldSchemas),
  ),
};

const directedFieldOf = ({ field, direction }: OrderingField): DirectedField => ({
  of: direction,
  object: encodeObject(directedFieldSchemas[direction], { field }),
});

export const rowsOrderedBy = (rows: RowsExpression, by: readonly OrderingField[]): RowsOrderedBy =>
  new RowsOrderedBy(rows, by.map(directedFieldOf));
