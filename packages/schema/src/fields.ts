import { encodeSchema, type Field, type Item, type LinkItem } from "@estoc/object";

export type BytesItem = { readonly type: "bytes"; readonly optional?: never };
/** why: `format` is written as left out, so that an item of a format is not taken for one of none. */
export type IntegerItem = { readonly type: "integer"; readonly format?: never; readonly optional?: never };
export type UnixMillisecondsItem = {
  readonly type: "integer";
  readonly format: "unix-milliseconds";
  readonly optional?: never;
};
export type StringItem = { readonly type: "string"; readonly format?: never; readonly optional?: never };
export type DateItem = { readonly type: "string"; readonly format: "date"; readonly optional?: never };
export type BooleanItem = { readonly type: "boolean"; readonly optional?: never };
export type ArrayField<I extends Item> = { readonly type: "array"; readonly items: I; readonly optional?: never };
export type SetField<I extends Item> = { readonly type: "set"; readonly items: I; readonly optional?: never };
export type OptionalField<I extends Item> = Omit<I, "optional"> & { readonly optional: true };

// biome-ignore lint/nursery/noUnsafeTypeAssertion: what a link leads to is told by the type alone, and the document holds none of it.
export const link = <T = unknown>(): LinkItem<T> => ({ type: "link" }) as LinkItem<T>;
export const bytes = (): BytesItem => ({ type: "bytes" });
export const integer = (): IntegerItem => ({ type: "integer" });
export type UnixMilliseconds = number;
export const unixMilliseconds = (): UnixMillisecondsItem => ({ type: "integer", format: "unix-milliseconds" });
export const string = (): StringItem => ({ type: "string" });
/** must: a writer gives a day as RFC 3339 writes a full-date, such as `2026-10-20`. */
export const date = (): DateItem => ({ type: "string", format: "date" });
export const boolean = (): BooleanItem => ({ type: "boolean" });
export const array = <I extends Item>(items: I): ArrayField<I> => ({ type: "array", items });
export const set = <I extends Item>(items: I): SetField<I> => ({ type: "set", items });
export const optional = <I extends Item>(field: I): OptionalField<I> => ({ ...field, optional: true });

export function schema<const T extends string, F extends { readonly [name: string]: Field }>(title: T, fields: F) {
  return encodeSchema({ title, fields });
}
