import {
  type DataObject,
  type DataOf,
  encodeObject,
  itemsOf,
  type LinkItem,
  type LinkValue,
  memberOf,
  type Reader,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import { type IntegerItem, integer, link, schema, string } from "@estoc/schema";
import { Rows } from "./collection.ts";
import { rowsAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { linkTo } from "./links.ts";

export type UnnestedRowSchema<S extends SchemaObject = SchemaObject, T = unknown> = SchemaObject<{
  readonly title: "Unnested Row";
  readonly fields: {
    readonly row: LinkItem<DataObject<S>>;
    readonly index: IntegerItem;
    readonly item: LinkItem<T>;
  };
}>;

/**
 * - why: given for the rows unnested and for what their items link to, as that of joined rows is for the rows on
 *   each side. Which rows they are unnested of is told by the query and by the types, and what `item` links to by
 *   the types alone.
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

  static async read({ data }: RowsUnnestedAt["object"], reader: Reader): Promise<Rows<UnnestedRowSchema>> {
    return new Rows(new RowsUnnestedAt(await rowsAt(reader, data.rows.link), data.field), unnestedRowSchema());
  }

  readonly of = "rowsUnnestedAt";
  readonly rows: Rows<S>;
  readonly field: string;
  readonly object: DataObject<typeof RowsUnnestedAt.schema>;

  constructor(rows: Rows<S>, field: string) {
    requireLinksAt(rows.rowSchema, field);
    super([rows]);
    this.rows = rows;
    this.field = field;
    this.object = encodeObject(RowsUnnestedAt.schema, { rows: linkTo(rows.query.object), field });
  }

  collectionLinkedAt(field: string): Rows<S> | undefined {
    return field === "row" ? this.rows : undefined;
  }
}

export { RowsUnnestedAt };

export type LinkedByItemsAt<F extends ValueMap, N extends keyof F> = F[N] extends readonly LinkValue<infer T>[]
  ? T
  : unknown;

export const rowsUnnestedAt = <S extends SchemaObject, N extends keyof DataOf<S> & string>(
  rows: Rows<S>,
  field: N,
): Rows<UnnestedRowSchema<S, LinkedByItemsAt<DataOf<S>, N>>> =>
  new Rows(new RowsUnnestedAt(rows, field), unnestedRowSchema<S, LinkedByItemsAt<DataOf<S>, N>>());
