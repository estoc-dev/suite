import { type Item, isValueList, itemsOf, type Link, LinkValue, type SchemaObject, type Value } from "@estoc/object";
import { fieldOf } from "@estoc/query";
import type { SqliteValue } from "@estoc/store/sqlite";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

export type FieldValue = NonNullable<SqliteValue>;

type JsonItem = boolean | number | string;

const refuse = (rowSchema: SchemaObject, name: string): never => {
  throw new Error(`a row of ${rowSchema.title} holds under ${name} what its schema has no field for`);
};

/**
 * why: SQLite has no array, and a statement opens the items of one that is JSON. JSON has no bytes
 * and no link, so those are the text that the schema tells to read back as what they are.
 */
function jsonItemOf(rowSchema: SchemaObject, name: string, item: Value): JsonItem {
  if (item instanceof LinkValue) return item.link;
  if (item instanceof Uint8Array) return bytesToHex(item);
  return typeof item === "object" ? refuse(rowSchema, name) : item;
}

function itemOfJson(items: Item, item: JsonItem): Value {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the schema tells that the item is a link, which the type of a JSON item does not.
  if (items.type === "link") return new LinkValue(item as Link<unknown>);
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the schema tells that the item is bytes, which JSON holds as hex text.
  return items.type === "bytes" ? hexToBytes(item as string) : item;
}

/**
 * why: kept as what SQLite holds of the type that the schema tells, so that a statement compares
 * it and puts it in order. Written to bytes, a longer string would come after a shorter one, and a
 * number below zero after those above.
 */
export function fieldValueOf(rowSchema: SchemaObject, name: string, value: Value): FieldValue {
  if (typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof LinkValue) return value.link;
  if (value instanceof Uint8Array) return value;
  if (!isValueList(value)) return refuse(rowSchema, name);
  return JSON.stringify(value.map((item) => jsonItemOf(rowSchema, name, item)));
}

export function valueKeptAs(rowSchema: SchemaObject, name: string, fieldValue: FieldValue): Value {
  const field = fieldOf(rowSchema, name);
  const items = itemsOf(field);
  if (items !== undefined)
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the schema tells that the field holds a list, which is kept as JSON text.
    return (JSON.parse(fieldValue as string) as JsonItem[]).map((item) => itemOfJson(items, item));
  if (field.type === "boolean") return fieldValue === 1;
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the schema tells that the field holds a link, which is kept as its text.
  return field.type === "link" ? new LinkValue(fieldValue as Link<unknown>) : fieldValue;
}
