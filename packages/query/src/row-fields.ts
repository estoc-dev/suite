import { type Field, itemsOf, memberOf, type SchemaObject } from "@estoc/object";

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

export const holdsLinks = (field: Field): boolean => field.type === "link" || itemsOf(field)?.type === "link";

export function requireFieldHoldingLinks({ title, fields }: SchemaObject, name: string): void {
  const field = memberOf(fields, name);
  if (field === undefined || !holdsLinks(field)) throw new Error(`a row of ${title} may hold no links under ${name}`);
}
