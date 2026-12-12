import {
  hasLoneSurrogate,
  isInteger,
  isValueMap,
  LinkValue,
  memberOf,
  type Value,
  type ValueMap,
} from "./object-format.ts";
import { encodedOrderOf } from "./set.ts";

const itemTypes = ["link", "bytes", "integer", "string", "boolean"] as const;

const typesWithItems = ["array", "set"] as const;

const types = [...typesWithItems, ...itemTypes] as const;

/** why: a format says what the values of a field mean and checks nothing; which values fit is left to the type. */
const formats = { integer: ["unix-milliseconds"], string: ["date"] } as const;

type Formats = typeof formats;

type ItemType =
  | { readonly type: Exclude<(typeof itemTypes)[number], keyof Formats> }
  | { readonly [T in keyof Formats]: { readonly type: T; readonly format?: Formats[T][number] } }[keyof Formats];

/**
 * - why: an item is no array and no set, so that an array or a set holds values one deep.
 * - why: not optional, since an array has no place left empty.
 */
export type Item = ItemType & { readonly optional?: never };

/** why: an array or a set that holds nothing says what a field left out would, so neither is optional. */
export type Field =
  | (ItemType & { readonly optional?: true })
  | { readonly type: (typeof typesWithItems)[number]; readonly items: Item; readonly optional?: never };

export const itemsOf = (field: Field): Item | undefined => ("items" in field ? field.items : undefined);

export function typeNameOf(field: Field): string {
  const items = itemsOf(field);
  return items === undefined ? field.type : `${field.type} of ${items.type}`;
}

/**
 * - why: no data is checked against the title; it sets apart two schemas of the same fields.
 * - why: a link field does not name the schema of what it links to, so that a reader checks data
 *   with the schema and its root schema alone.
 * - must: a field says no bounds, lengths or fixed values; the program that reads the object checks
 *   those.
 */
export type SchemaDocument = {
  readonly title: string;
  readonly fields: { readonly [name: string]: Field };
};

/**
 * - why: a schema links to the schema it is written to, and a blob cannot hold its own link, so the
 *   last of them is a name and no object.
 * - why: how a schema is read is not told here, since a change to any byte of this gives every schema
 *   and object another link.
 * - must: a change that gives a schema already written another meaning, in place of refusing it,
 *   comes with another name.
 */
export const rootText = "Estoc Schema";

const problemOf: { readonly [T in Field["type"]]: (value: Value) => string | undefined } = {
  array: (value) => (Array.isArray(value) ? undefined : "not an array"),
  set: (value) => (Array.isArray(value) ? undefined : "not a set"),
  link: (value) => (value instanceof LinkValue ? undefined : "not a link"),
  bytes: (value) => (value instanceof Uint8Array ? undefined : "not bytes"),
  integer: (value) =>
    isInteger(value)
      ? undefined
      : Number.isInteger(value)
        ? "of magnitude beyond 2^53 - 1, the bound of the integers this implementation holds"
        : "not an integer",
  string: (value) =>
    typeof value !== "string"
      ? "not a string"
      : hasLoneSurrogate(value)
        ? "holds a lone surrogate, which no string of an object does"
        : undefined,
  boolean: (value) => (typeof value === "boolean" ? undefined : "not a boolean"),
};

function* problemsAt(value: Value, type: Field, path: string): Generator<string> {
  const problem = problemOf[type.type](value);
  const itemType = itemsOf(type);
  if (problem !== undefined) yield `${path}: ${problem}`;
  else if (itemType !== undefined) {
    const items = value as readonly Value[];
    for (const [index, item] of items.entries()) yield* problemsAt(item, itemType, `${path}/${index}`);
    if (type.type === "set") yield* problemsOfOrder(items, itemType, path);
  }
}

/**
 * why: an item that does not fit is passed over, and the one after it is held against the last that
 * fits, since whatever takes its place leaves those two in the order they are in.
 */
function* problemsOfOrder(items: readonly Value[], itemType: Item, path: string): Generator<string> {
  let last: Value | undefined;
  for (const [index, item] of items.entries()) {
    if (problemOf[itemType.type](item) !== undefined) continue;
    if (last !== undefined) {
      const order = encodedOrderOf(last, item);
      if (order === 0) yield `${path}/${index}: held twice, and a set holds each item once`;
      else if (order > 0) yield `${path}/${index}: held after an item that its bytes come before`;
    }
    last = item;
  }
}

/**
 * why: what fits is answered from the fields and the data alone, so the link of a schema fixes all
 * that its data is checked against.
 */
export function* problemsOfData(data: ValueMap, fields: SchemaDocument["fields"]): Generator<string> {
  for (const name of Object.keys(data)) if (!Object.hasOwn(fields, name)) yield `#/${name}: not a field of the schema`;
  for (const [name, field] of Object.entries(fields)) {
    const value = memberOf(data, name);
    if (value !== undefined) yield* problemsAt(value, field, `#/${name}`);
    else if (field.optional !== true) yield `#/${name}: left out`;
  }
}

/** why: no type of a field takes a map of fields by name, so what a document holds is checked here and by no schema of fields. */
export function* problemsOfDocument({ fields, ...others }: ValueMap): Generator<string> {
  yield* problemsOfData(others, { title: { type: "string" } });
  if (fields === undefined) yield "#/fields: left out";
  else if (!isValueMap(fields)) yield "#/fields: not a map";
  else for (const [name, field] of Object.entries(fields)) yield* problemsOfField(field, `#/fields/${name}`);
}

function* problemsOfField(field: Value, path: string): Generator<string> {
  if (!isValueMap(field)) {
    yield `${path}: not a map`;
    return;
  }
  const { optional, items, ...type } = field;
  yield* problemsOfType(type, types, path);
  if (typesWithItems.some((each) => each === type.type)) {
    if (items === undefined) yield `${path}: does not say what its items are`;
    else if (!isValueMap(items)) yield `${path}/items: not a map`;
    else yield* problemsOfType(items, itemTypes, `${path}/items`);
    if (optional !== undefined) yield `${path}/optional: an array or a set may hold no items, so it is not optional`;
  } else {
    if (items !== undefined) yield `${path}/items: only an array or a set has items`;
    if (optional !== undefined && optional !== true) yield `${path}/optional: not true`;
  }
}

function* problemsOfType(
  { type, format, ...others }: ValueMap,
  taken: readonly string[],
  path: string,
): Generator<string> {
  if (type === undefined) yield `${path}: holds no type`;
  else if (!taken.some((each) => each === type)) yield `${path}/type: not one of ${taken.join(", ")}`;
  if (format !== undefined) {
    const formatsTaken = typeof type === "string" ? memberOf<readonly Value[]>(formats, type) : undefined;
    if (formatsTaken === undefined) yield `${path}/format: its type has no format`;
    else if (!formatsTaken.includes(format)) yield `${path}/format: not one of ${formatsTaken.join(", ")}`;
  }
  for (const name of Object.keys(others)) yield `${path}/${name}: not a member of a type`;
}
