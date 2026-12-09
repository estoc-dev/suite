import { encodeValue, type Field, LinkValue, type Schema, type SchemaDocument, type Value } from "@estoc/object";
import type { FieldValue } from "./outcomes-backend.ts";

export const fieldOf = ({ fields }: SchemaDocument, name: string): Field | undefined =>
  Object.hasOwn(fields, name) ? fields[name] : undefined;

export function fieldValueOf(schema: Schema, field: string, value: Value): FieldValue {
  if (typeof value === "number" || typeof value === "string") return value;
  /**
   * why: the string that a blob is kept under, for a statement to join the two. A field that takes
   * any value is joined to none, and there a link is bytes, apart from a string of the same text.
   */
  if (value instanceof LinkValue && fieldOf(schema.document, field)?.type === "link") return value.link;
  return encodeValue(value);
}
