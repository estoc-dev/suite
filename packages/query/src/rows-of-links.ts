import type { Schema, SchemaObject, ValueMap } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import type { LinkData } from "./blob-rows.ts";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import type { FunctionName, NamedFunction } from "./named-function.ts";
import { requireLinkAt } from "./row-fields.ts";

abstract class RowsOfLinks<F extends ValueMap> extends DeclaredRows<F> {
  readonly links: RowsExpression<LinkData>;
  readonly rowSchema: SchemaObject<F>;

  constructor(links: RowsExpression<LinkData>, rowSchema: SchemaObject<F>) {
    super([links]);
    this.links = links;
    this.rowSchema = rowSchema;
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

class RowsOfSchema<F extends ValueMap = ValueMap> extends RowsOfLinks<F> {
  readonly of = "rowsOf";
}

/**
 * why: holds the name and not the function, since a queryable keeps the rows of a blob under the name and
 * runs the function its `FunctionTable` holds under it.
 */
class RowsOfFunction<F extends ValueMap = ValueMap> extends RowsOfLinks<F> {
  readonly of = "rowsOfFunction";
  readonly name: FunctionName;

  constructor(links: RowsExpression<LinkData>, name: FunctionName, rowSchema: SchemaObject<F>) {
    super(links, rowSchema);
    this.name = name;
  }
}

export const heldObjectSchema = schema("Held Object", { schema: link<Schema>(), object: link() });

export type HeldObjectData = DataOf<typeof heldObjectSchema>;

class RowsOfObjects<F extends ValueMap = ValueMap> extends RowsOfLinks<F> {
  readonly of = "rowsOfObjects";
}

export type { RowsOfFunction, RowsOfObjects, RowsOfSchema };

export function rowsOfSchema<F extends ValueMap>(
  links: RowsExpression<LinkData>,
  rowSchema: SchemaObject<F>,
): RowsOfSchema<F> {
  requireLinkAt(links.rowSchema, "link");
  return new RowsOfSchema(links, rowSchema);
}

export function rowsOfFunction<F extends ValueMap>(
  links: RowsExpression<LinkData>,
  { name, rows }: NamedFunction<F>,
): RowsOfFunction<F> {
  requireLinkAt(links.rowSchema, "link");
  return new RowsOfFunction(links, name, rows);
}

export function rowsOfObjects(links: RowsExpression<LinkData>): RowsOfObjects<HeldObjectData> {
  requireLinkAt(links.rowSchema, "link");
  return new RowsOfObjects(links, heldObjectSchema);
}
