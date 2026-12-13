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
import { DeclaredRows, kindOfRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { LinkedObjects, linkTo } from "./linked-objects.ts";
import { rowMembersOf, rowSchemaOf } from "./members.ts";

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

class RowsUnnestedAt extends DeclaredRows<DataOf<typeof rowsUnnestedAtKind>> {
  readonly of = "rowsUnnestedAt";
  readonly rows: RowsExpression;
  readonly members = rowMembersOf(unnestedRowSchema);

  constructor(object: TypedObject<DataOf<typeof rowsUnnestedAtKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.rows = linked.rowsAt(object.data.rows);
    requireLinksAt(rowSchemaOf(this.rows.members), object.data.field);
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    return field === "row" ? this.rows : undefined;
  }
}

export type { RowsUnnestedAt };

export const kindsOfUnnestedRows = {
  rowsUnnestedAt: kindOfRows(rowsUnnestedAtKind, RowsUnnestedAt),
};

export type LinkedByItemsAt<F extends ValueMap, N extends keyof F> = F[N] extends readonly LinkValue<infer T>[]
  ? T
  : unknown;

export function rowsUnnestedAt(rows: RowsExpression, field: string): RowsUnnestedAt {
  return new RowsUnnestedAt(
    encodeObject(rowsUnnestedAtKind, { rows: linkTo(rows.object), field }),
    new LinkedObjects([rows]),
  );
}
