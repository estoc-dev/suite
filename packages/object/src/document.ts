import { isValueMap, LinkValue, memberOf, type Value, type ValueMap } from "./object-format.ts";
import { encodedOrderOf } from "./set.ts";

const itemTypes = ["link", "bytes", "integer", "string", "boolean"] as const;

const typesWithItems = ["array", "set"] as const;

const types = [...typesWithItems, ...itemTypes, "any"] as const;

/** why: a format says what the values of a field mean and checks nothing; which values fit is left to the type. */
const formats = { integer: ["unix-milliseconds"], string: ["date"] } as const;

type Formats = typeof formats;

const formatsOf: { readonly [type: string]: readonly Value[] | undefined } = formats;

type ItemType =
  | { readonly type: Exclude<(typeof itemTypes)[number], keyof Formats> }
  | { readonly [T in keyof Formats]: { readonly type: T; readonly format?: Formats[T][number] } }[keyof Formats];

/**
 * - why: an item is no array, set or value of any type, so that a field holds values one deep at most.
 * - why: not optional, since an array has no place left empty.
 */
export type Item = ItemType & { readonly optional?: never };

/** why: an array or a set that holds nothing says what a field left out would, so neither is optional. */
export type Field =
  | ((ItemType | { readonly type: "any" }) & { readonly optional?: true })
  | { readonly type: (typeof typesWithItems)[number]; readonly items: Item; readonly optional?: never };

export const itemsOf = (field: Field): Item | undefined => ("items" in field ? field.items : undefined);

export function typeNameOf(field: Field): string {
  const items = itemsOf(field);
  return items === undefined ? field.type : `${field.type} of ${items.type}`;
}

/** why: no data is checked against the title; it sets apart two schemas of the same fields. */
export type SchemaDocument = {
  readonly title: string;
  readonly fields: { readonly [name: string]: Field };
};

export const rootDocument: SchemaDocument = {
  title: "Schema",
  fields: { title: { type: "string" }, fields: { type: "any" } },
};

export type RootData = { readonly title: string; readonly fields: Value };

/**
 * - why: what `fields` may hold is more than the root schema can say, so it is checked here.
 * - must: a field says no bounds, lengths or fixed values; the program that reads the object checks
 *   those.
 * - why: no place in a document takes a link, so the closure of a schema is the schema and its root
 *   schema.
 */
export function documentOf({ title, fields }: RootData): SchemaDocument {
  if (!isValueMap(fields)) throw new Error("a schema holds fields, each by name");
  for (const [name, field] of Object.entries(fields)) validateField(field, `the field ${name}`);
  return { title, fields: fields as SchemaDocument["fields"] };
}

function validateField(field: Value, place: string): void {
  const { optional, items, ...type } = membersOf(field, place);
  if (optional !== undefined && optional !== true)
    throw new Error(`${place} is marked optional with true, or not marked`);
  validateType(type, place, types);
  if (typesWithItems.includes(type.type as (typeof typesWithItems)[number])) {
    if (optional !== undefined) throw new Error(`${place} holds items and may hold none, so it is not optional`);
    if (items === undefined) throw new Error(`${place} holds items, and says what its items are`);
    const itemsPlace = `the items of ${place}`;
    validateType(membersOf(items, itemsPlace), itemsPlace, itemTypes);
  } else if (items !== undefined) {
    throw new Error(`${place} is not an array or a set, and has no items`);
  }
}

function validateType({ type, format, ...rest }: ValueMap, place: string, taken: readonly string[]): void {
  if (!taken.includes(type as string)) throw new Error(`the type of ${place} is one of ${taken.join(", ")}`);
  refuseMembers(rest, `${place} holds a type, and a format where its type has one`);
  const known = formatsOf[type as string] ?? [];
  if (format !== undefined && !known.includes(format))
    throw new Error(
      known.length > 0
        ? `the format of ${place} is one of ${known.join(", ")}`
        : `${place} is of a type with no format`,
    );
}

function membersOf(value: Value, place: string): ValueMap {
  if (!isValueMap(value)) throw new Error(`${place} is a map`);
  return value;
}

function refuseMembers(members: ValueMap, rule: string): void {
  const names = Object.keys(members);
  if (names.length > 0) throw new Error(`${rule}, not ${names.join(", ")}`);
}

const fits: { readonly [T in Field["type"]]: (value: Value) => boolean } = {
  array: Array.isArray,
  set: Array.isArray,
  link: (value) => value instanceof LinkValue,
  bytes: (value) => value instanceof Uint8Array,
  integer: Number.isInteger,
  string: (value) => typeof value === "string",
  boolean: (value) => typeof value === "boolean",
  any: () => true,
};

const mismatch: { readonly [T in Field["type"]]: string } = {
  array: "not an array",
  set: "not a set",
  link: "not a link",
  bytes: "not bytes",
  integer: "not an integer",
  string: "not a string",
  boolean: "not a boolean",
  any: "not a value",
};

function* problemsAt(value: Value, type: Field, path: string): Generator<string> {
  const itemType = itemsOf(type);
  if (!fits[type.type](value)) yield `${path}: ${mismatch[type.type]}`;
  else if (itemType !== undefined) {
    const items = value as readonly Value[];
    for (const [index, item] of items.entries()) yield* problemsAt(item, itemType, `${path}/${index}`);
    if (type.type === "set" && items.every(fits[itemType.type])) yield* problemsOfOrder(items, path);
  }
}

function* problemsOfOrder(items: readonly Value[], path: string): Generator<string> {
  for (const [index, item] of items.entries()) {
    if (index === 0) continue;
    const order = encodedOrderOf(items[index - 1] as Value, item);
    if (order === 0) yield `${path}/${index}: held twice, and a set holds each item once`;
    else if (order > 0) yield `${path}/${index}: held after an item that its bytes come before`;
  }
}

/**
 * why: what fits is answered from the document and the data alone, so the link of a schema fixes all
 * that its data is checked against.
 */
export function problemsOf(data: ValueMap, { fields }: SchemaDocument): string[] {
  const problems = Object.keys(data)
    .filter((name) => !Object.hasOwn(fields, name))
    .map((name) => `#/${name}: not a field of the schema`);
  for (const [name, field] of Object.entries(fields)) {
    const value = memberOf(data, name);
    if (value === undefined) {
      if (field.optional !== true) problems.push(`#/${name}: left out`);
    } else {
      for (const problem of problemsAt(value, field, `#/${name}`)) problems.push(problem);
    }
  }
  return problems;
}
