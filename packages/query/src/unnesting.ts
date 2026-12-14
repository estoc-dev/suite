import {
  encodeObject,
  itemsOf,
  type LinkValue,
  memberOf,
  type Reader,
  type SchemaObject,
  type TypedObject,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, integer, link, schema, string } from "@estoc/schema";
import { type Blobs, type Rows, rowsOfSharedSchema } from "./collection.ts";
import { rowsAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { type LinkedValue, linkTo } from "./linked-values.ts";

/**
 * - why: one schema for the rows unnested of every array and set, as for the rows of every join. Which rows
 *   they are unnested of is told by the query and by the types, and what `item` links to by the types alone.
 * - why: an unnested row holds the index of its item as well, so two items of an array that hold the same are
 *   two rows.
 */
export const unnestedRowSchema = schema("Unnested Row", { row: link(), index: integer(), item: link() });

export type UnnestedRowData<F extends ValueMap = ValueMap, T = unknown> = {
  readonly row: LinkValue<TypedObject<F>>;
  readonly index: number;
  readonly item: LinkValue<T>;
};

function requireLinksAt({ title, fields }: SchemaObject, name: string): void {
  const field = memberOf(fields, name);
  if (field === undefined || itemsOf(field)?.type !== "link")
    throw new Error(`a row of ${title} may hold no array or set of links under ${name}`);
}

class RowsUnnestedAt<F extends ValueMap = ValueMap> extends CollectionDerivation<DataOf<typeof RowsUnnestedAt.schema>> {
  static readonly schema = schema("Rows Unnested At", { rows: link(), field: string() });

  static async read({ data }: RowsUnnestedAt["object"], reader: Reader): Promise<Rows<UnnestedRowData>> {
    return rowsOfSharedSchema(new RowsUnnestedAt(await rowsAt(reader, data.rows.link), data.field), unnestedRowSchema);
  }

  readonly of = "rowsUnnestedAt";
  readonly rows: Rows<F>;
  readonly field: string;
  readonly object: TypedObject<DataOf<typeof RowsUnnestedAt.schema>>;

  constructor(rows: Rows<F>, field: string) {
    requireLinksAt(rows.rowSchema, field);
    super();
    this.rows = rows;
    this.field = field;
    this.object = encodeObject(RowsUnnestedAt.schema, { rows: linkTo(rows.query.object), field });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.rows.query];
  }

  get dependencies(): readonly Blobs[] {
    return [this.rows];
  }

  collectionLinkedAt(field: string): Rows<F> | undefined {
    return field === "row" ? this.rows : undefined;
  }
}

export { RowsUnnestedAt };

export type LinkedByItemsAt<F extends ValueMap, N extends keyof F> = F[N] extends readonly LinkValue<infer T>[]
  ? T
  : unknown;

export const rowsUnnestedAt = <F extends ValueMap, N extends keyof F & string>(
  rows: Rows<F>,
  field: N,
): Rows<UnnestedRowData<F, LinkedByItemsAt<F, N>>> =>
  rowsOfSharedSchema(new RowsUnnestedAt(rows, field), unnestedRowSchema);
