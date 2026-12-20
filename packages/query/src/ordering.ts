import {
  type Blob,
  blobsOf,
  type DataObject,
  encodeObject,
  type LinkItem,
  type Reader,
  type SchemaObject,
} from "@estoc/object";
import { array, type IntegerItem, integer, link, schema, string } from "@estoc/schema";
import { Rows } from "./collection.ts";
import { rowsAt, type VariantOf, valuesAt, variantAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { linkTo } from "./links.ts";
import { fieldOf } from "./row-fields.ts";

export type OrderedRowSchema<S extends SchemaObject = SchemaObject> = SchemaObject<{
  readonly title: "Ordered Row";
  readonly fields: { readonly index: IntegerItem; readonly row: LinkItem<DataObject<S>> };
}>;

/**
 * why: given for the rows put in order, as that of joined rows is for the rows on each side. Which rows those are
 * is told by the query and by the types.
 */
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
class RowsOrderedBy<S extends SchemaObject = SchemaObject> extends CollectionDerivation<typeof RowsOrderedBy.schema> {
  static readonly schema = schema("Rows Ordered By", { rows: link(), by: array(link()) });

  static async read({ data }: RowsOrderedBy["object"], reader: Reader): Promise<Rows<OrderedRowSchema>> {
    return new Rows(
      new RowsOrderedBy(
        await rowsAt(reader, data.rows.link),
        await valuesAt(reader, data.by, (reader, link) => variantAt(reader, link, directedFieldSchemas)),
      ),
      orderedRowSchema(),
    );
  }

  readonly of = "rowsOrderedBy";
  readonly rows: Rows<S>;
  readonly by: readonly DirectedField[];
  readonly object: DataObject<typeof RowsOrderedBy.schema>;

  constructor(rows: Rows<S>, by: readonly DirectedField[]) {
    for (const directedField of by) fieldOf(rows.rowSchema, directedField.object.data.field);
    super([rows]);
    this.rows = rows;
    this.by = by;
    this.object = encodeObject(RowsOrderedBy.schema, {
      rows: linkTo(rows.query.object),
      by: by.map(({ object }) => linkTo(object)),
    });
  }

  protected override get parameterBlobs(): readonly Blob[] {
    return this.by.flatMap(({ object }) => blobsOf(object));
  }

  collectionLinkedAt(field: string): Rows<S> | undefined {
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
  rows: Rows<S>,
  by: readonly OrderingField[],
): Rows<OrderedRowSchema<S>> => new Rows(new RowsOrderedBy(rows, by.map(directedFieldOf)), orderedRowSchema<S>());
