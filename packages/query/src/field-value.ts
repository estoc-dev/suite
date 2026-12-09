import { decodeValue, encodeValue, type Link, LinkValue, type Schema, type Value } from "@estoc/object";
import type { SqliteValue } from "@estoc/store/sqlite";
import { fieldOf } from "./expression.ts";

export type FieldValue = NonNullable<SqliteValue>;

const holdsLink = (rowSchema: Schema, field: string): boolean => fieldOf(rowSchema, field).type === "link";

/**
 * why: SQLite puts in order what it keeps, so a number and a string are kept as they are. Written to
 * bytes, a longer string would come after a shorter one, and a number below zero after those above.
 */
export function fieldValueOf(rowSchema: Schema, field: string, value: Value): FieldValue {
  if (typeof value === "number" || typeof value === "string") return value;
  /**
   * why: the string that a blob is kept under, for a statement to join the two. A field that takes
   * any value is joined to none, and there a link is bytes, apart from a string of the same text.
   */
  if (value instanceof LinkValue && holdsLink(rowSchema, field)) return value.link;
  return encodeValue(value);
}

export function valueKeptAs(rowSchema: Schema, field: string, fieldValue: FieldValue): Value {
  if (typeof fieldValue === "number") return fieldValue;
  if (typeof fieldValue !== "string") return decodeValue(fieldValue);
  return holdsLink(rowSchema, field) ? new LinkValue(fieldValue as Link<unknown>) : fieldValue;
}
