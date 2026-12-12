import { type Field, type LinkValue, memberOf, type SchemaObject, type ValueMap } from "@estoc/object";

export type ComparedValue = LinkValue<unknown> | string | number | boolean;

export function fieldOf({ title, fields }: SchemaObject, name: string): Field {
  const field = memberOf(fields, name);
  if (field === undefined) throw new Error(`a row of ${title} has no field ${name}`);
  return field;
}

export function requireFieldIn({ title, fields }: SchemaObject): void {
  if (Object.keys(fields).length === 0)
    throw new Error(`rows of ${title} hold no field, so they tell only whether there are any`);
}

export function requireLinkAt({ title, fields }: SchemaObject, name: string): void {
  const field = memberOf(fields, name);
  if (field?.type !== "link" || field.optional === true)
    throw new Error(`a row of ${title} may hold no link under ${name}`);
}

export const comparedTypes: readonly string[] = ["link", "string", "integer", "boolean"];

/**
 * why: a schema that the rows of every use of an operator share says that a field holds a link and not what
 * the link leads to, so the compiler is told that of each use here.
 */
export const sharedRowSchema = <S extends ValueMap, F extends S>(rowSchema: SchemaObject<S>): SchemaObject<F> =>
  rowSchema as SchemaObject<ValueMap> as SchemaObject<F>;
