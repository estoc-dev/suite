import {
  type DataObject,
  encodeObject,
  type FieldValues,
  type FieldValuesOf,
  itemsOf,
  type LinkItem,
  memberOf,
  type Reference,
  type SchemaObject,
} from "@estoc/object";
import { type IntegerItem, integer, link, schema, string } from "@estoc/schema";
import { Rows } from "./collection.ts";
import { rowsAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { linkTo } from "./links.ts";
import { type MemberType, RowType } from "./member-type.ts";

export type UnnestedRowSchema<S extends SchemaObject = SchemaObject, T = unknown> = SchemaObject<{
  readonly title: "Unnested Row";
  readonly fields: {
    readonly row: LinkItem<DataObject<S>>;
    readonly index: IntegerItem;
    readonly item: LinkItem<T>;
  };
}>;

/**
 * - why: the type of what `item` links to is given apart, as no collection holds the fields of that beside
 *   the link for `collectionLinkedAt` to tell.
 * - why: an unnested row holds the index of its item as well, so two items of an array that hold the same are
 *   two rows.
 */
export const unnestedRowSchema = <S extends SchemaObject = SchemaObject, T = unknown>(): UnnestedRowSchema<S, T> =>
  schema("Unnested Row", { row: link<DataObject<S>>(), index: integer(), item: link<T>() });

function requireLinksAt({ title, fields }: SchemaObject, name: string): void {
  const field = memberOf(fields, name);
  if (field === undefined || itemsOf(field)?.type !== "link")
    throw new Error(`a row of ${title} may hold no array or set of links under ${name}`);
}

class RowsUnnestedAt<S extends SchemaObject = SchemaObject> extends CollectionDerivation<typeof RowsUnnestedAt.schema> {
  static readonly schema = schema("Rows Unnested At", { rows: link(), field: string() });

  static async read(object: RowsUnnestedAt["object"]): Promise<Rows<UnnestedRowSchema>> {
    const { data } = object;
    return new Rows(new RowsUnnestedAt(await rowsAt(data.rows), data.field), unnestedRowSchema());
  }

  readonly of = "rowsUnnestedAt";
  readonly rows: Rows<S>;
  readonly field: string;
  readonly memberType: MemberType;
  readonly object: DataObject<typeof RowsUnnestedAt.schema>;

  constructor(rows: Rows<S>, field: string) {
    requireLinksAt(rows.rowSchema, field);
    super([rows]);
    this.rows = rows;
    this.field = field;
    const typeOfItems = rows.query.memberType.typeLinkedAt(field);
    this.memberType = new RowType(unnestedRowSchema(), [
      ["row", rows.query.memberType],
      ...(typeOfItems === undefined ? [] : [["item", typeOfItems] as const]),
    ]);
    this.object = encodeObject(RowsUnnestedAt.schema, { rows: linkTo(rows.query.object), field });
  }

  collectionLinkedAt(field: string): Rows<S> | undefined {
    return field === "row" ? this.rows : undefined;
  }
}

export { RowsUnnestedAt };

export type LinkedByItemsAt<F extends FieldValues, N extends keyof F> = F[N] extends readonly Reference<infer T>[]
  ? T
  : unknown;

export const rowsUnnestedAt = <S extends SchemaObject, N extends keyof FieldValuesOf<S> & string>(
  rows: Rows<S>,
  field: N,
): Rows<UnnestedRowSchema<S, LinkedByItemsAt<FieldValuesOf<S>, N>>> =>
  new Rows(new RowsUnnestedAt(rows, field), unnestedRowSchema<S, LinkedByItemsAt<FieldValuesOf<S>, N>>());
