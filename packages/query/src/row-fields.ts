import { type Field, type FieldSchema, type LinkValue, memberOf } from "@estoc/object";

export type ComparedValue = LinkValue<unknown> | string | number | boolean;

export function fieldOf({ title, fields }: FieldSchema, name: string): Field {
  const field = memberOf(fields, name);
  if (field === undefined) throw new Error(`a row of ${title} has no field ${name}`);
  return field;
}

export function requireFieldIn({ title, fields }: FieldSchema): void {
  if (Object.keys(fields).length === 0)
    throw new Error(`rows of ${title} hold no field, so they tell only whether there are any`);
}

export function requireLinkAt({ title, fields }: FieldSchema, name: string): void {
  const field = memberOf(fields, name);
  if (field?.type !== "link" || field.optional === true)
    throw new Error(`a row of ${title} may hold no link under ${name}`);
}

export const comparedTypes: readonly string[] = ["link", "string", "integer", "boolean"];
