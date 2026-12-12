import type { Schema, SchemaObject, ValueMap } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import type { FunctionName, NamedFunction } from "./named-function.ts";
import { requireLinkAt } from "./row-fields.ts";
import type { RowsGiven } from "./rows-given.ts";

/**
 * why: the rows of links read are a parameter of it and not a `RowsExpression`, so a queryable that reads
 * links of more kinds than are declared there puts these among its own.
 */
export interface RowsOfSchema<L, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOf";
  readonly links: L;
}

/**
 * why: the function is told by its name alone, so an expression is data, and a queryable that runs
 * functions looks the name up among those it was given.
 */
export interface RowsOfFunction<L, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOfFunction";
  readonly links: L;
  readonly name: FunctionName;
}

export const heldObjectSchema = schema("Held Object", { schema: link<Schema>(), object: link() });

export type HeldObjectData = DataOf<typeof heldObjectSchema>;

export interface RowsOfObjects<L, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOfObjects";
  readonly links: L;
}

export function rowsOfSchema<L extends RowsGiven, F extends ValueMap>(
  links: L,
  rowSchema: SchemaObject<F>,
): RowsOfSchema<L, F> {
  requireLinkAt(links.rowSchema, "link");
  return { of: "rowsOf", links, rowSchema };
}

export function rowsOfFunction<L extends RowsGiven, F extends ValueMap>(
  links: L,
  { name, rows }: NamedFunction<F>,
): RowsOfFunction<L, F> {
  requireLinkAt(links.rowSchema, "link");
  return { of: "rowsOfFunction", links, name, rowSchema: rows };
}

export function rowsOfObjects<L extends RowsGiven>(links: L): RowsOfObjects<L, HeldObjectData> {
  requireLinkAt(links.rowSchema, "link");
  return { of: "rowsOfObjects", links, rowSchema: heldObjectSchema };
}
