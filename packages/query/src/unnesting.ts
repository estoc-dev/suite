import {
  encodeObject,
  itemsOf,
  type LinkValue,
  memberOf,
  type SchemaObject,
  type TypedObject,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, integer, link, schema, string } from "@estoc/schema";
import { type Blobs, Rows } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import { kindOf, type LinkedValue, linkTo } from "./linked-objects.ts";
import { rowMembersOf } from "./members.ts";

/**
 * - why: one schema for the rows unnested of every array and set, as for the rows of every join. Which rows
 *   they are unnested of is told by the expression and by the types, and what `item` links to by the types alone.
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

const rowsUnnestedAtKind = schema("Rows Unnested At", { rows: link(), field: string() });

class RowsUnnestedAt<F extends ValueMap = ValueMap> extends DeclaredRows<DataOf<typeof rowsUnnestedAtKind>> {
  readonly of = "rowsUnnestedAt";
  readonly rows: Rows<F>;
  readonly field: string;
  readonly members = rowMembersOf(unnestedRowSchema);
  readonly object: TypedObject<DataOf<typeof rowsUnnestedAtKind>>;

  constructor(rows: Rows<F>, field: string) {
    requireLinksAt(rows.rowSchema, field);
    super();
    this.rows = rows;
    this.field = field;
    this.object = encodeObject(rowsUnnestedAtKind, { rows: linkTo(rows.expression.object), field });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.rows.expression];
  }

  get collectionDependencies(): readonly Blobs[] {
    return [this.rows];
  }

  rowsLinkedAt(field: string): Rows<F> | undefined {
    return field === "row" ? this.rows : undefined;
  }
}

export type { RowsUnnestedAt };

export const kindsOfUnnestedRows = {
  rowsUnnestedAt: kindOf(
    rowsUnnestedAtKind,
    ({ data }, linked) => new Rows(new RowsUnnestedAt(linked.rowsAt(data.rows), data.field)),
  ),
};

export type LinkedByItemsAt<F extends ValueMap, N extends keyof F> = F[N] extends readonly LinkValue<infer T>[]
  ? T
  : unknown;

export const rowsUnnestedAt = <F extends ValueMap, N extends keyof F & string>(
  rows: Rows<F>,
  field: N,
): Rows<UnnestedRowData<F, LinkedByItemsAt<F, N>>> => new Rows(new RowsUnnestedAt(rows, field));
