import { LinkValue, ObjectValue, objectFormat, type Schema, type Value } from "@estoc/object";
import { fieldOf } from "./definition.ts";
import type { FieldValue } from "./outcomes-backend.ts";

export function fieldValueOf(schema: Schema, field: string, value: Value): FieldValue {
  if (typeof value === "number" || typeof value === "string") return value;
  /**
   * why: the string that a blob is kept under, for a statement to join the two. A field that takes
   * any value is joined to none, and there a link is bytes, apart from a string of the same text.
   */
  if (value instanceof LinkValue && fieldOf(schema.document, field)?.type === "link") return value.link;
  /**
   * why: the object format writes objects, not a value on its own, so the bytes are those of the row
   * that would hold the value in that field alone.
   */
  return objectFormat.encode(new ObjectValue(schema.link, { [field]: value }));
}
