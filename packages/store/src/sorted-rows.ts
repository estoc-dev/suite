import { type EncodedObject, memberOf, type Schema, type Value, type ValueMap } from "@estoc/object";
import type { FieldNames } from "./collection.ts";
import { fieldValueOf } from "./field-value.ts";
import type { FieldValue } from "./sqlite-backend.ts";

type KeyPart = FieldValue | undefined;

export function rowsSortedBy<F extends ValueMap>(
  rows: readonly EncodedObject<F>[],
  by: FieldNames<F>,
  schema: Schema<F>,
): EncodedObject<F>[] {
  return rows
    .map((row) => ({ key: by.map((name) => keyPartOf(schema, name, memberOf(row.data, name))), row }))
    .sort((a, b) => compareKeys(a.key, b.key) || compareParts(a.row.link, b.row.link))
    .map(({ row }) => row);
}

const keyPartOf = (schema: Schema, name: string, value: Value | undefined): KeyPart =>
  value === undefined ? undefined : fieldValueOf(schema, name, value);

function compareKeys(a: readonly KeyPart[], b: readonly KeyPart[]): number {
  for (let i = 0; i < a.length && i < b.length; i++) {
    const order = compareParts(a[i], b[i]);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

function compareParts(a: KeyPart, b: KeyPart): number {
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    // biome-ignore lint/style/noNonNullAssertion: each index is below the length it is checked against
    for (let i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
    return a.length - b.length;
  }
  if (typeof a !== typeof b) return rankOf(a) - rankOf(b);
  return a === b ? 0 : (a as number | string) < (b as number | string) ? -1 : 1;
}

function rankOf(part: KeyPart): number {
  return part === undefined ? 0 : typeof part === "number" ? 1 : typeof part === "string" ? 2 : 3;
}
