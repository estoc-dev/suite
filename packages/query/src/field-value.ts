import {
  decodeValue,
  encodeValue,
  type Item,
  itemsOf,
  type Link,
  LinkValue,
  type Schema,
  type Value,
} from "@estoc/object";
import type { SqliteValue } from "@estoc/store/sqlite";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { fieldOf } from "./expression.ts";

export type FieldValue = NonNullable<SqliteValue>;

type JsonItem = boolean | number | string;

const refuse = (rowSchema: Schema, name: string): never => {
  throw new Error(`a row of ${rowSchema.document.title} holds under ${name} what its schema has no field for`);
};

/**
 * why: SQLite has no array, and a statement opens the items of one that is JSON. JSON has no bytes
 * and no link, so those are the text that the schema tells to read back as what they are.
 */
function jsonItemOf(rowSchema: Schema, name: string, item: Value): JsonItem {
  if (item instanceof LinkValue) return item.link;
  if (item instanceof Uint8Array) return bytesToHex(item);
  return typeof item === "object" ? refuse(rowSchema, name) : item;
}

function itemOfJson(items: Item, item: JsonItem): Value {
  if (items.type === "link") return new LinkValue(item as Link<unknown>);
  return items.type === "bytes" ? hexToBytes(item as string) : item;
}

/**
 * why: kept as what SQLite holds of the type that the schema tells, so that a statement compares
 * it, puts it in order and opens it. Written to bytes, a longer string would come after a shorter
 * one, a number below zero after those above, and a statement would read nothing of an array.
 */
export function fieldValueOf(rowSchema: Schema, name: string, value: Value): FieldValue {
  if (typeof value === "number" || typeof value === "string") return value;
  /**
   * why: a field that takes any value tells no type to read it back by, so what is no number and no
   * string is the bytes it is written to. A link is so apart from a string of the same text.
   */
  if (fieldOf(rowSchema, name).type === "any") return encodeValue(value);
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof LinkValue) return value.link;
  if (value instanceof Uint8Array) return value;
  if (!Array.isArray(value)) return refuse(rowSchema, name);
  return JSON.stringify(value.map((item: Value) => jsonItemOf(rowSchema, name, item)));
}

export function valueKeptAs(rowSchema: Schema, name: string, fieldValue: FieldValue): Value {
  const field = fieldOf(rowSchema, name);
  const items = itemsOf(field);
  if (items !== undefined)
    return (JSON.parse(fieldValue as string) as JsonItem[]).map((item) => itemOfJson(items, item));
  if (field.type === "any") return fieldValue instanceof Uint8Array ? decodeValue(fieldValue) : fieldValue;
  if (field.type === "boolean") return fieldValue === 1;
  return field.type === "link" ? new LinkValue(fieldValue as Link<unknown>) : fieldValue;
}
