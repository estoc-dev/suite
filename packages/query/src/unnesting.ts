import { type EncodedObject, itemsOf, type LinkValue, memberOf, type SchemaObject, type ValueMap } from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import type { RowsGiven } from "./rows-given.ts";

/**
 * - why: one schema for the rows unnested of every array and set, as for the rows of every join. Which rows
 *   they are unnested of is told by the expression and by the types, and what `item` links to by the types alone.
 * - why: an unnested row holds the index of its item as well, so two items of an array that hold the same are
 *   two rows.
 */
export const unnestedRowSchema = schema("Unnested Row", { row: link(), index: integer(), item: link() });

export type UnnestedRowData<F extends ValueMap = ValueMap, T = unknown> = {
  readonly row: LinkValue<EncodedObject<F>>;
  readonly index: number;
  readonly item: LinkValue<T>;
};

export interface RowsUnnestedAt<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsUnnestedAt";
  readonly rows: R;
  readonly field: string;
}

function requireLinksAt({ title, fields }: SchemaObject, name: string): void {
  const field = memberOf(fields, name);
  if (field === undefined || itemsOf(field)?.type !== "link")
    throw new Error(`a row of ${title} may hold no array or set of links under ${name}`);
}

export type LinkedByItemsAt<F extends ValueMap, N extends keyof F> = F[N] extends readonly LinkValue<infer T>[]
  ? T
  : unknown;

// why: the compiler is told which rows they are unnested of and what the items link to, and the one schema of
// unnested rows does not say.
const unnestedRowSchemaOf = <F extends ValueMap, T>(): SchemaObject<UnnestedRowData<F, T>> =>
  unnestedRowSchema as SchemaObject<ValueMap> as SchemaObject<UnnestedRowData<F, T>>;

export function rowsUnnestedAt<F extends ValueMap, N extends keyof F & string, R extends RowsGiven<F>>(
  rows: R & RowsGiven<F>,
  field: N,
): RowsUnnestedAt<R, UnnestedRowData<F, LinkedByItemsAt<F, N>>> {
  requireLinksAt(rows.rowSchema, field);
  return { of: "rowsUnnestedAt", rowSchema: unnestedRowSchemaOf(), rows, field };
}
