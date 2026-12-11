import { type EncodedObject, itemsOf, type LinkValue, type Schema, type ValueMap } from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import type { RowsGiven } from "./rows-given.ts";

/**
 * - why: one schema for the items of every array and set, as for the entries of every join. Which rows
 *   they are items of is told by the expression and by the types, and what they link to by the types alone.
 * - why: an item holds its index as well, so two items of an array that hold the same are two rows.
 */
export const itemSchema = schema("Item", { row: link(), index: integer(), item: link() });

export type ItemData<F extends ValueMap = ValueMap, T = unknown> = {
  readonly row: LinkValue<EncodedObject<F>>;
  readonly index: number;
  readonly item: LinkValue<T>;
};

export interface RowsOfItemsAt<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOfItemsAt";
  readonly rows: R;
  readonly field: string;
}

function requireLinksAt({ document }: Schema, name: string): void {
  const field = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
  if (field === undefined || itemsOf(field)?.type !== "link")
    throw new Error(`a row of ${document.title} may hold no array or set of links under ${name}`);
}

export type LinkedByItemsAt<F extends ValueMap, N extends keyof F> = F[N] extends readonly LinkValue<infer T>[]
  ? T
  : unknown;

// why: the compiler is told which rows the items are of and what they link to, and the one schema of items does not say.
const itemSchemaOf = <F extends ValueMap, T>(): Schema<ItemData<F, T>> =>
  itemSchema as Schema<ValueMap> as Schema<ItemData<F, T>>;

export function rowsOfItemsAt<F extends ValueMap, N extends keyof F & string, R extends RowsGiven<F>>(
  rows: R & RowsGiven<F>,
  field: N,
): RowsOfItemsAt<R, ItemData<F, LinkedByItemsAt<F, N>>> {
  requireLinksAt(rows.rowSchema, field);
  return { of: "rowsOfItemsAt", rowSchema: itemSchemaOf(), rows, field };
}
