import type { Field, LinkValue, Schema } from "@estoc/object";

export type ComparedValue = LinkValue<unknown> | string | number | boolean;

export function fieldOf({ document }: Schema, name: string): Field {
  const field = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
  if (field === undefined) throw new Error(`a row of ${document.title} has no field ${name}`);
  return field;
}

export function requireFieldIn({ document }: Schema): void {
  if (Object.keys(document.fields).length === 0)
    throw new Error(`rows of ${document.title} hold no field, so they tell only whether there are any`);
}

export function requireLinkAt({ document }: Schema, name: string): void {
  const field = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
  if (field?.type !== "link" || field.optional === true)
    throw new Error(`a row of ${document.title} may hold no link under ${name}`);
}

export const comparedTypes: readonly string[] = ["link", "string", "integer", "boolean"];
