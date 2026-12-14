import { encodeObject, type LinkValue, type TypedObject, type ValueMap } from "@estoc/object";
import { array, type DataOf, integer, link, schema, string } from "@estoc/schema";
import { type Blobs, type Rows, rowsOfSharedSchema } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import type { LinkedObjects, VariantOf } from "./linked-objects.ts";
import { type LinkedValue, linkedValueOf, linkTo } from "./linked-values.ts";
import { fieldOf } from "./row-fields.ts";

/**
 * why: one schema for the rows of every ordering, as for the rows of every join. Which rows are
 * put in order is told by the formula and by the types.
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

/**
 * - why: the order is held by the rows it gives, each under `index`, and not by the place a row is read
 *   at, so what reads a part of the order compares that field as any other.
 * - must: which value goes first is the queryable's to tell, and it puts the rows in one order each time
 *   it reads a snapshot, also those that hold the same under each field of `by`.
 */
class RowsOrderedBy<F extends ValueMap = ValueMap> extends DeclaredRows<DataOf<typeof RowsOrderedBy.schema>> {
  static readonly schema = schema("Rows Ordered By", { rows: link(), by: array(link()) });
  static readonly schemasLinked = Object.values(directedFieldSchemas);

  static declaredOf({ data }: RowsOrderedBy["object"], linked: LinkedObjects): Rows<OrderedRowData> {
    return rowsOfSharedSchema(
      new RowsOrderedBy(
        linked.rowsAt(data.rows),
        data.by.map((directedField) => linked.variantAt(directedField, directedFieldSchemas)),
      ),
      orderedRowSchema,
    );
  }

  readonly of = "rowsOrderedBy";
  readonly rows: Rows<F>;
  readonly by: readonly DirectedField[];
  readonly object: TypedObject<DataOf<typeof RowsOrderedBy.schema>>;

  constructor(rows: Rows<F>, by: readonly DirectedField[]) {
    for (const directedField of by) fieldOf(rows.rowSchema, directedField.object.data.field);
    super();
    this.rows = rows;
    this.by = by;
    this.object = encodeObject(RowsOrderedBy.schema, {
      rows: linkTo(rows.formula.object),
      by: by.map(({ object }) => linkTo(object)),
    });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.rows.formula, ...this.by.map(({ object }) => linkedValueOf(object))];
  }

  get collectionDependencies(): readonly Blobs[] {
    return [this.rows];
  }

  rowsLinkedAt(field: string): Rows<F> | undefined {
    return field === "row" ? this.rows : undefined;
  }

  override get ordering(): RowsOrderedBy<F> {
    return this;
  }
}

export { RowsOrderedBy };

const directedFieldOf = ({ field, direction }: OrderingField): DirectedField => ({
  of: direction,
  object: encodeObject(directedFieldSchemas[direction], { field }),
});

export const rowsOrderedBy = <F extends ValueMap>(
  rows: Rows<F>,
  by: readonly OrderingField[],
): Rows<OrderedRowData<F>> => rowsOfSharedSchema(new RowsOrderedBy(rows, by.map(directedFieldOf)), orderedRowSchema);
