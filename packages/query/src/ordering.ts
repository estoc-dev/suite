import { type DataObject, encodeObject, type LinkItem, type SchemaObject } from "@estoc/object";
import { array, type IntegerItem, integer, link, schema, string } from "@estoc/schema";
import { CollectionNode } from "./collection-node.ts";
import { linkTo } from "./links.ts";
import { type MemberType, RowType } from "./member-type.ts";
import { RowQuery } from "./queries.ts";
import { rowQueryAt, type VariantOf, valuesAt, variantAt } from "./query-at.ts";
import { fieldOf } from "./row-fields.ts";

export type OrderedRowSchema<S extends SchemaObject = SchemaObject> = SchemaObject<{
  readonly title: "Ordered Row";
  readonly fields: { readonly index: IntegerItem; readonly row: LinkItem<DataObject<S>> };
}>;

export const orderedRowSchema = <S extends SchemaObject = SchemaObject>(): OrderedRowSchema<S> =>
  schema("Ordered Row", { index: integer(), row: link<DataObject<S>>() });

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
class RowsOrderedBy<S extends SchemaObject = SchemaObject> extends CollectionNode<typeof RowsOrderedBy.schema> {
  static readonly schema = schema("Rows Ordered By", { rows: link(), by: array(link()) });

  static async read(object: RowsOrderedBy["object"]): Promise<RowQuery<OrderedRowSchema>> {
    const { data } = object;
    return new RowQuery(
      new RowsOrderedBy(
        await rowQueryAt(data.rows),
        await valuesAt(data.by, (reference) => variantAt(reference, directedFieldSchemas)),
      ),
      orderedRowSchema(),
    );
  }

  readonly of = "rowsOrderedBy";
  readonly rows: RowQuery<S>;
  readonly by: readonly DirectedField[];
  readonly memberType: MemberType;
  readonly object: DataObject<typeof RowsOrderedBy.schema>;

  constructor(rows: RowQuery<S>, by: readonly DirectedField[]) {
    for (const directedField of by) fieldOf(rows.rowSchema, directedField.object.data.field);
    super([rows]);
    this.rows = rows;
    this.by = by;
    this.memberType = new RowType(orderedRowSchema(), [["row", rows.node.memberType]]);
    this.object = encodeObject(RowsOrderedBy.schema, {
      rows: linkTo(rows.node.object),
      by: by.map(({ object }) => linkTo(object)),
    });
  }

  collectionLinkedAt(field: string): RowQuery<S> | undefined {
    return field === "row" ? this.rows : undefined;
  }

  override get ordering(): RowsOrderedBy<S> {
    return this;
  }
}

export { RowsOrderedBy };

const directedFieldOf = ({ field, direction }: OrderingField): DirectedField =>
  direction === "ascending"
    ? { of: direction, object: encodeObject(directedFieldSchemas.ascending, { field }) }
    : { of: direction, object: encodeObject(directedFieldSchemas.descending, { field }) };

export const rowsOrderedBy = <S extends SchemaObject>(
  rows: RowQuery<S>,
  by: readonly OrderingField[],
): RowQuery<OrderedRowSchema<S>> =>
  new RowQuery(new RowsOrderedBy(rows, by.map(directedFieldOf)), orderedRowSchema<S>());
