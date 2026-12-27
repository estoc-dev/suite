import type { Problem } from "./problem.ts";
import type { SetValue } from "./set.ts";
import { encodedOrderOf } from "./set.ts";
import type { BlobAt } from "./tagged-object.ts";
import {
  hasLoneSurrogate,
  isInteger,
  isValueList,
  isValueMap,
  LinkValue,
  memberOf,
  type Value,
  type ValueMap,
} from "./value.ts";

const itemTypes = ["link", "bytes", "integer", "string", "boolean"] as const;

const typesWithItems = ["array", "set"] as const;

const types = [...typesWithItems, ...itemTypes] as const;

/** why: a format says what the values of a field mean and checks nothing; which values fit is left to the type. */
const formats = { integer: ["unix-milliseconds"], string: ["date"] } as const;

type Formats = typeof formats;

type ItemType =
  | { readonly type: Exclude<(typeof itemTypes)[number], keyof Formats> }
  | { readonly [T in keyof Formats]: { readonly type: T; readonly format?: Formats[T][number] } }[keyof Formats];

/** why: not optional, since an array has no place left empty. */
export type Item = ItemType & { readonly optional?: never };

/** why: an array or a set that holds nothing says what a field left out would, so neither is optional. */
export type Field =
  | (ItemType & { readonly optional?: true })
  | { readonly type: (typeof typesWithItems)[number]; readonly items: Item; readonly optional?: never };

declare const target: unique symbol;

/**
 * - why: a document does not say what a link leads to, so the type of a link field tells it apart, and no bytes
 *   hold it.
 * - why: the member is not optional, so that a link field written with no such type is not taken for one that leads
 *   to anything named.
 */
export type LinkItem<T = unknown> = {
  readonly type: "link";
  readonly optional?: never;
  readonly [target]: T;
};

type ValuesOfItems = {
  readonly bytes: Uint8Array;
  readonly integer: number;
  readonly string: string;
  readonly boolean: boolean;
};

/**
 * why: a link field is read as the link alone and written of the blob that it links to, so that an object is
 * written only of blobs at hand, and its scope gives each of them.
 */
type LinkForms<T> = {
  readonly read: LinkValue<T>;
  readonly written: BlobAt<T>;
};

export type LinkForm = keyof LinkForms<unknown>;

type ValueOfItem<I, L extends LinkForm> = I extends { readonly type: infer K }
  ? K extends keyof ValuesOfItems
    ? ValuesOfItems[K]
    : K extends "link"
      ? LinkForms<I extends { readonly [target]: infer T } ? T : unknown>[L]
      : never
  : never;

type HeldFieldValue<F, L extends LinkForm = "read"> = F extends { readonly type: infer K; readonly items: infer I }
  ? K extends "set"
    ? SetValue<ValueOfItem<I, L>>
    : readonly ValueOfItem<I, L>[]
  : ValueOfItem<F, L>;

/**
 * - why: a field whose type does not say that it is held counts as one that may be left out, as a field read of a
 *   schema tells the compiler no more than that it may be either.
 * - why: `type` is asked for besides, as a type whose members may all be left out takes none that names no member
 *   of it, and a field written with no `optional` names none.
 */
type FieldValue<F> = F extends { readonly type: string; readonly optional?: never }
  ? HeldFieldValue<F>
  : HeldFieldValue<F> | undefined;

/**
 * - why: told of each field apart and not read of the data, as data whose names the types are not told is a map of
 *   the values held, which tells of no field that it may be left out.
 * - why: where a name is not told, no field is told apart, one named besides included, as the data written with the
 *   schema is that map, and a field told apart would be read as holding less than is written under it.
 */
export type FieldValues<F extends SchemaDocument["fields"] = SchemaDocument["fields"]> = string extends keyof F
  ? { readonly [name: string]: FieldValue<F[string]> }
  : { readonly [N in keyof F]: FieldValue<F[N]> };

/** why: none where the names are not told, so that data read with a schema of any fields stays a map of values. */
type OptionalIn<F> = string extends keyof F
  ? never
  : { [N in keyof F]: undefined extends FieldValue<F[N]> ? N : never }[keyof F];

export type DataOfFields<F extends SchemaDocument["fields"], L extends LinkForm = "read"> = {
  readonly [N in Exclude<keyof F, OptionalIn<F>>]: HeldFieldValue<F[N], L>;
} & {
  readonly [N in OptionalIn<F>]?: HeldFieldValue<F[N], L>;
} extends infer D
  ? { readonly [N in keyof D]: D[N] }
  : never;

export const itemsOf = (field: Field): Item | undefined => ("items" in field ? field.items : undefined);

export function typeNameOf(field: Field): string {
  const items = itemsOf(field);
  return items === undefined ? field.type : `${field.type} of ${items.type}`;
}

/**
 * - why: no data is checked against the title; it sets apart two schemas of the same fields.
 * - why: a link field does not name the schema of what it links to, so that a reader checks data
 *   with the schema alone.
 * - must: a field says no bounds, lengths or fixed values; the program that reads the object checks
 *   those.
 */
export type SchemaDocument = {
  readonly title: string;
  readonly fields: { readonly [name: string]: Field };
};

/**
 * - why: a blob cannot hold its own link, so the schema that schema objects are written to is no schema object
 *   itself, and the type of every schema object is the link of this plain text.
 * - why: how a schema is read is not told here, since a change to any byte of this gives every schema
 *   and object another link.
 * - must: a change that gives a schema already written another meaning, in place of refusing it,
 *   comes with another name.
 */
export const rootText = "Estoc Schema";

const messageOf: { readonly [T in Field["type"]]: (value: Value) => string | undefined } = {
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

function* problemsAt(value: Value, type: Field, path: Problem["path"]): Generator<Problem> {
  const message = messageOf[type.type](value);
  const itemType = itemsOf(type);
  if (message !== undefined) yield { path, message };
  else if (itemType !== undefined && isValueList(value)) {
    for (const [index, item] of value.entries()) yield* problemsAt(item, itemType, [...path, String(index)]);
    if (type.type === "set") yield* problemsOfOrder(value, itemType, path);
  }
}

/**
 * why: an item that does not fit is passed over, and the one after it is held against the last that
 * fits, since whatever takes its place leaves those two in the order they are in.
 */
function* problemsOfOrder(items: readonly Value[], itemType: Item, path: Problem["path"]): Generator<Problem> {
  let last: Value | undefined;
  for (const [index, item] of items.entries()) {
    if (messageOf[itemType.type](item) !== undefined) continue;
    if (last !== undefined) {
      const order = encodedOrderOf(last, item);
      const itemPath = [...path, String(index)];
      if (order === 0) yield { path: itemPath, message: "held twice, and a set holds each item once" };
      else if (order > 0) yield { path: itemPath, message: "held after an item that its bytes come before" };
    }
    last = item;
  }
}

/**
 * why: what fits is answered from the fields and the data alone, so the link of a schema fixes all
 * that its data is checked against.
 */
export function* problemsOfData(data: ValueMap, fields: SchemaDocument["fields"]): Generator<Problem> {
  for (const name of Object.keys(data))
    if (!Object.hasOwn(fields, name)) yield { path: [name], message: "not a field of the schema" };
  for (const [name, field] of Object.entries(fields)) {
    const value = memberOf(data, name);
    if (value !== undefined) yield* problemsAt(value, field, [name]);
    else if (field.optional !== true) yield { path: [name], message: "left out" };
  }
}

/** why: no type of a field takes a map of fields by name, so what a document holds is checked here and by no schema of fields. */
export function* problemsOfDocument({ fields, ...others }: ValueMap): Generator<Problem> {
  yield* problemsOfData(others, { title: { type: "string" } });
  if (fields === undefined) yield { path: ["fields"], message: "left out" };
  else if (!isValueMap(fields)) yield { path: ["fields"], message: "not a map" };
  else for (const [name, field] of Object.entries(fields)) yield* problemsOfField(field, ["fields", name]);
}

function* problemsOfField(field: Value, path: Problem["path"]): Generator<Problem> {
  if (!isValueMap(field)) {
    yield { path, message: "not a map" };
    return;
  }
  const { optional, items, ...type } = field;
  yield* problemsOfType(type, types, path);
  if (typesWithItems.some((each) => each === type.type)) {
    if (items === undefined) yield { path, message: "does not say what its items are" };
    else if (!isValueMap(items)) yield { path: [...path, "items"], message: "not a map" };
    else yield* problemsOfType(items, itemTypes, [...path, "items"]);
    if (optional !== undefined)
      yield { path: [...path, "optional"], message: "an array or a set may hold no items, so it is not optional" };
  } else {
    if (items !== undefined) yield { path: [...path, "items"], message: "only an array or a set has items" };
    if (optional !== undefined && optional !== true) yield { path: [...path, "optional"], message: "not true" };
  }
}

function* problemsOfType(
  { type, format, ...others }: ValueMap,
  taken: readonly string[],
  path: Problem["path"],
): Generator<Problem> {
  if (type === undefined) yield { path, message: "holds no type" };
  else if (!taken.some((each) => each === type))
    yield { path: [...path, "type"], message: `not one of ${taken.join(", ")}` };
  if (format !== undefined) {
    const formatsTaken = typeof type === "string" ? memberOf<readonly Value[]>(formats, type) : undefined;
    if (formatsTaken === undefined) yield { path: [...path, "format"], message: "its type has no format" };
    else if (!formatsTaken.includes(format))
      yield { path: [...path, "format"], message: `not one of ${formatsTaken.join(", ")}` };
  }
  for (const name of Object.keys(others)) yield { path: [...path, name], message: "not a member of a type" };
}
