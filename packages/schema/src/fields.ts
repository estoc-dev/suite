import {
  encodeSchema,
  type Field,
  type Item,
  type LinkValue,
  type Schema,
  type SetValue,
  type Value,
} from "@estoc/object";

declare const value: unique symbol;

type Read<T> = { readonly [value]?: T };

export type ItemOf<T> = Item & Read<T>;

type AnyOf<T> = { readonly type: "any"; readonly optional?: never } & Read<T>;

export type FieldOf<T> = Field & { readonly optional?: never } & Read<T>;

export type OptionalOf<T> = Field & { readonly optional: true } & Read<T>;

export const link = <T = unknown>(): ItemOf<LinkValue<T>> => ({ type: "link" });
export const bytes = (): ItemOf<Uint8Array> => ({ type: "bytes" });
export const integer = (): ItemOf<number> => ({ type: "integer" });
export type UnixMilliseconds = number;
export const unixMilliseconds = (): ItemOf<UnixMilliseconds> => ({ type: "integer", format: "unix-milliseconds" });
export const string = (): ItemOf<string> => ({ type: "string" });
/** must: a writer gives a day as RFC 3339 writes a full-date, such as `2026-10-20`. */
export const date = (): ItemOf<string> => ({ type: "string", format: "date" });
export const boolean = (): ItemOf<boolean> => ({ type: "boolean" });
export const array = <T>(items: ItemOf<T>): FieldOf<readonly T[]> => ({ type: "array", items });
export const set = <T>(items: ItemOf<T>): FieldOf<SetValue<T>> => ({ type: "set", items });
export const any = (): AnyOf<Value> => ({ type: "any" });
export const optional = <T>(field: ItemOf<T> | AnyOf<T>): OptionalOf<T> => ({ ...field, optional: true });

type FieldsOf = { readonly [name: string]: FieldOf<unknown> | OptionalOf<unknown> };
type OptionalIn<F extends FieldsOf> = { [N in keyof F]: F[N] extends OptionalOf<unknown> ? N : never }[keyof F];
type ValueOf<F> = F extends Read<infer T> ? T : never;
type DataOfFields<F extends FieldsOf> = { readonly [N in Exclude<keyof F, OptionalIn<F>>]: ValueOf<F[N]> } & {
  readonly [N in OptionalIn<F>]?: ValueOf<F[N]>;
} extends infer D
  ? { readonly [N in keyof D]: D[N] }
  : never;

/** why: a field that is written as a number is named by a string in the object, as any other is. */
type NamedFields<F extends FieldsOf> = { readonly [N in keyof F as N extends number ? `${N}` : N]: F[N] };

export function schema<F extends FieldsOf>(title: string, fields: F): Schema<DataOfFields<NamedFields<F>>> {
  return encodeSchema({ title, fields });
}

export type DataOf<S extends Schema> = S extends Schema<infer F> ? F : never;
