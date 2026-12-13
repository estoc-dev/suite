import {
  type Bytes,
  type Field,
  type LinkValue,
  memberOf,
  type SchemaObject,
  type SetValue,
  type TypedObject,
  type ValueMap,
} from "@estoc/object";
import type { ComparedValue } from "./value-objects.ts";

/** why: links are compared as addresses, so a link is compared with one that is said to link to anything. */
export type ValueComparedWith<T> = T extends LinkValue<unknown> ? LinkValue<unknown> : Extract<T, ComparedValue>;

export type LinkedField<F extends ValueMap> = FieldGiving<F, LinkValue<unknown>>;

export type MemberLinkedBy<T> = T extends LinkValue<infer M extends Bytes<unknown>> ? M : never;

export type FieldGiving<F extends ValueMap, T> = {
  [M in keyof F & string]: [F[M]] extends [T] ? M : never;
}[keyof F & string];

export type FieldTaking<G extends ValueMap, T> = {
  [N in keyof G & string]: [T] extends [G[N]] ? N : never;
}[keyof G & string];

/**
 * - why: asked of the link and not of `FieldGiving` over what it leads to, which takes any name where the
 *   link leads to no rows.
 * - why: a row that leaves the link out has no row to take a field of, so where the link may be left out
 *   the field is given to one that may be left out alone.
 */
export type FieldGivingAt<F extends ValueMap, K extends keyof F, T> =
  NonNullable<F[K]> extends LinkValue<TypedObject<infer L extends ValueMap>>
    ? { [M in keyof L & string]: [L[M] | Extract<F[K], undefined>] extends [T] ? M : never }[keyof L & string]
    : never;

/** why: a field is joined with one that holds the same type and not one that fits it, as the two are held to be the same value. */
export type FieldJoinedWith<G extends ValueMap, T> = [ValueComparedWith<T>] extends [never]
  ? never
  : {
      [M in keyof G & string]: [ValueComparedWith<G[M]>] extends [ValueComparedWith<T>]
        ? [ValueComparedWith<T>] extends [ValueComparedWith<G[M]>]
          ? M
          : never
        : never;
    }[keyof G & string];

type ItemOrdered<T> = T extends LinkValue<unknown> ? LinkValue<unknown> : T;

/**
 * why: links are compared as addresses, so a link, or an array or a set of links, is compared with one
 * that is said to lead to anything else.
 */
type ValueOrdered<T> =
  T extends SetValue<infer I>
    ? SetValue<ItemOrdered<I>>
    : T extends readonly (infer I)[]
      ? readonly ItemOrdered<I>[]
      : ItemOrdered<T>;

/** why: a field that may be left out is taken by the type of what it holds, since a row that leaves it out is not kept. */
export type FieldOrderedWith<F extends ValueMap, T> = {
  [M in keyof F & string]: [ValueOrdered<NonNullable<F[M]>>] extends [ValueOrdered<NonNullable<T>>]
    ? [ValueOrdered<NonNullable<T>>] extends [ValueOrdered<NonNullable<F[M]>>]
      ? M
      : never
    : never;
}[keyof F & string];

export type OptionalField<F extends ValueMap> = {
  [M in keyof F & string]: undefined extends F[M] ? M : never;
}[keyof F & string];

export function fieldOf({ title, fields }: SchemaObject, name: string): Field {
  const field = memberOf(fields, name);
  if (field === undefined) throw new Error(`a row of ${title} has no field ${name}`);
  return field;
}

export function requireFieldIn({ title, fields }: SchemaObject): void {
  if (Object.keys(fields).length === 0)
    throw new Error(`rows of ${title} hold no field, so they tell only whether there are any`);
}

export function requireLinkAt({ title, fields }: SchemaObject, name: string): void {
  const field = memberOf(fields, name);
  if (field?.type !== "link" || field.optional === true)
    throw new Error(`a row of ${title} may hold no link under ${name}`);
}
