import { type EncodedObject, itemsOf, type LinkValue, memberOf, type SchemaObject, type ValueMap } from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { sharedRowSchema } from "./row-fields.ts";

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

class RowsUnnestedAt<F extends ValueMap = ValueMap> extends DeclaredRows<F> {
  readonly of = "rowsUnnestedAt";
  readonly rows: RowsExpression;
  readonly rowSchema: SchemaObject<F>;
  readonly field: string;

  constructor(rowSchema: SchemaObject<F>, rows: RowsExpression, field: string) {
    super([rows]);
    this.rowSchema = rowSchema;
    this.rows = rows;
    this.field = field;
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    return field === "row" ? this.rows : undefined;
  }
}

export type { RowsUnnestedAt };

function requireLinksAt({ title, fields }: SchemaObject, name: string): void {
  const field = memberOf(fields, name);
  if (field === undefined || itemsOf(field)?.type !== "link")
    throw new Error(`a row of ${title} may hold no array or set of links under ${name}`);
}

export type LinkedByItemsAt<F extends ValueMap, N extends keyof F> = F[N] extends readonly LinkValue<infer T>[]
  ? T
  : unknown;

export function rowsUnnestedAt<F extends ValueMap, N extends keyof F & string>(
  rows: RowsExpression<F>,
  field: N,
): RowsUnnestedAt<UnnestedRowData<F, LinkedByItemsAt<F, N>>> {
  requireLinksAt(rows.rowSchema, field);
  return new RowsUnnestedAt(sharedRowSchema(unnestedRowSchema), rows, field);
}
