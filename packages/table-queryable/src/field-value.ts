import {
  type Field,
  type Item,
  isValueList,
  itemsOf,
  type Link,
  LinkValue,
  type SchemaObject,
  type Value,
} from "@estoc/object";
import { readLink, readText, type SqliteValue } from "@estoc/store/sqlite";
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

const encoder = new TextEncoder();

function* bytesOrderedAsItem(item: JsonItem): Iterable<number> {
  if (typeof item === "boolean") yield Number(item);
  else if (typeof item === "number") {
    const bytes = new Uint8Array(8);
    // why: moved up by half the range and written from the highest byte, so integers below zero come first.
    new DataView(bytes.buffer).setBigUint64(0, BigInt(item) + 2n ** 63n);
    yield* bytes;
  } else {
    // why: a string ends in a zero and one within it is followed by 255, so a string that another begins with
    // comes first, whatever item follows it.
    for (const byte of encoder.encode(item)) yield* byte === 0 ? [0, 255] : [byte];
    yield 0;
  }
}

/**
 * why: SQLite compares bytes one after another, so these go in the order of the items of the list one after
 * another: each item follows a one and the list ends in a zero, so a list that another begins with comes first.
 */
export function bytesOrderedAsList(fieldValue: FieldValue): Uint8Array {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: `fieldValueOf` keeps a list as a JSON array of what `jsonItemOf` gives.
  const items = JSON.parse(readText(fieldValue)) as JsonItem[];
  return Uint8Array.from([...items.flatMap((item) => [1, ...bytesOrderedAsItem(item)]), 0]);
}

/** why: a link is given bare, as a table keeps the link and not the blob it leads to. */
export function valueKeptAs(field: Field, fieldValue: FieldValue): Value {
  const items = itemsOf(field);
  if (items !== undefined)
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: `fieldValueOf` keeps a list as a JSON array of what `jsonItemOf` gives.
    return (JSON.parse(readText(fieldValue)) as JsonItem[]).map((item) => itemOfJson(items, item));
  if (field.type === "boolean") return fieldValue === 1;
  return field.type === "link" ? new LinkValue(readLink(fieldValue)) : fieldValue;
}
