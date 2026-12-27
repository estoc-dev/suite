import {
  type DataObject,
  encodeObject,
  type FieldValues,
  type FieldValuesOf,
  itemsOf,
  type LinkItem,
  type LinkValue,
  memberOf,
  type SchemaObject,
} from "@estoc/object";
import { type IntegerItem, integer, link, schema, string } from "@estoc/schema";
import { CollectionNode } from "./collection-node.ts";
import { type MemberType, RowType } from "./member-type.ts";
import { RowQuery } from "./queries.ts";
import { readLinkedRowQuery } from "./read-query.ts";

export type UnnestedRowSchema<S extends SchemaObject = SchemaObject, T = unknown> = SchemaObject<{
  readonly title: "Unnested Row";
  readonly fields: {
    readonly row: LinkItem<DataObject<S>>;
    readonly index: IntegerItem;
    readonly item: LinkItem<T>;
  };
}>;

/**
 * - why: the type of what `item` links to is given apart, as no query holds the fields of that beside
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

class RowsUnnestedAt<S extends SchemaObject = SchemaObject> extends CollectionNode<typeof RowsUnnestedAt.schema> {
  static readonly schema = schema("Rows Unnested At", { rows: link(), field: string() });

  static async read(object: RowsUnnestedAt["object"]): Promise<RowQuery<UnnestedRowSchema>> {
    const { data } = object;
    return new RowQuery(
      new RowsUnnestedAt(await readLinkedRowQuery(object, data.rows), data.field),
      unnestedRowSchema(),
    );
  }

  readonly of = "rowsUnnestedAt";
  readonly rows: RowQuery<S>;
  readonly field: string;
  readonly memberType: MemberType;
  readonly object: DataObject<typeof RowsUnnestedAt.schema>;

  constructor(rows: RowQuery<S>, field: string) {
    requireLinksAt(rows.rowSchema, field);
    super([rows]);
    this.rows = rows;
    this.field = field;
    this.memberType = new RowType(unnestedRowSchema(), [
      ["row", rows.node.memberType],
      ["item", rows.node.memberType.typeLinkedAt(field)],
    ]);
    this.object = encodeObject(RowsUnnestedAt.schema, { rows: rows.node.object, field });
  }

  collectionLinkedAt(field: string): RowQuery<S> | undefined {
    return field === "row" ? this.rows : undefined;
  }
}

export { RowsUnnestedAt };

export type LinkedByItemsAt<F extends FieldValues, N extends keyof F> = F[N] extends readonly LinkValue<infer T>[]
  ? T
  : unknown;

export const rowsUnnestedAt = <S extends SchemaObject, N extends keyof FieldValuesOf<S> & string>(
  rows: RowQuery<S>,
  field: N,
): RowQuery<UnnestedRowSchema<S, LinkedByItemsAt<FieldValuesOf<S>, N>>> =>
  new RowQuery(new RowsUnnestedAt(rows, field), unnestedRowSchema<S, LinkedByItemsAt<FieldValuesOf<S>, N>>());
