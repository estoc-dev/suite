import type {
  Blob,
  DataObject,
  FieldValues,
  FieldValuesOf,
  Link,
  LinkValue,
  SchemaObject,
  SetValue,
  TaggedObject,
} from "@estoc/object";
import { fieldsHoldingSame, type SameFields } from "./joins.ts";
import { type MemberType, ObjectType, RowType } from "./member-type.ts";
import { ObjectQuery } from "./object-query.ts";
import { type ClassOf, type MemberOf, Query } from "./query.ts";
import type { QueryNode } from "./query-node.ts";
import { RowQuery } from "./row-query.ts";
import type { ComparedValue } from "./value-objects.ts";

// why: the other modules import the classes from here and not from query.ts or object-query.ts. The imports of each of
// those lead to the module that extends its class, so a module that imports one of them first has the class
// extended before it is declared.
export { type ClassOf, type MemberOf, ObjectQuery, Query, RowQuery };

/** why: links are compared as addresses, so a field that holds a link is compared with the link of any blob. */
export type ValueComparedWith<T> = T extends LinkValue<unknown> ? Link<unknown> : Extract<T, ComparedValue>;

export type LinkedField<F extends FieldValues> = FieldGiving<F, LinkValue<unknown>>;

export type FieldGiving<F extends FieldValues, T> = {
  [M in keyof F & string]: [F[M]] extends [T] ? M : never;
}[keyof F & string];

export type FieldTaking<G extends FieldValues, T> = {
  [N in keyof G & string]: [T] extends [G[N]] ? N : never;
}[keyof G & string];

/**
 * - why: asked of the link and not of `FieldGiving` over what it leads to, which takes any name where the
 *   link leads to no rows.
 * - why: a row that leaves the link out has no row to take a field of, so where the link may be left out
 *   the field is given to one that may be left out alone.
 */
export type FieldGivingAt<F extends FieldValues, K extends keyof F, T> =
  NonNullable<F[K]> extends LinkValue<DataObject<infer L extends SchemaObject>>
    ? {
        [M in keyof FieldValuesOf<L> & string]: [FieldValuesOf<L>[M] | Extract<F[K], undefined>] extends [T]
          ? M
          : never;
      }[keyof FieldValuesOf<L> & string]
    : never;

/** why: a field is joined with one that holds the same type and not one that fits it, as the two are held to be the same value. */
export type FieldJoinedWith<G extends FieldValues, T> = [ValueComparedWith<T>] extends [never]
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
export type FieldOrderedWith<F extends FieldValues, T> = {
  [M in keyof F & string]: [ValueOrdered<NonNullable<F[M]>>] extends [ValueOrdered<NonNullable<T>>]
    ? [ValueOrdered<NonNullable<T>>] extends [ValueOrdered<NonNullable<F[M]>>]
      ? M
      : never
    : never;
}[keyof F & string];

export type OptionalField<F extends FieldValues> = {
  [M in keyof F & string]: undefined extends F[M] ? M : never;
}[keyof F & string];

/**
 * why: a class with a private field and not the object of the two names, so that an object written out,
 * whose names the types have not held to the fields of each side, is not taken.
 */
export class SameFieldsTold {
  readonly #sameFields: SameFields;

  constructor(sameFields: SameFields) {
    this.#sameFields = sameFields;
  }

  get sameFields(): SameFields {
    return this.#sameFields;
  }
}

/**
 * - why: the variance is written out, since `S` and `T` stand only in the bounds of `same`, which the
 *   compiler does not compare, and a function written for sides of other fields would be taken.
 * - why: `S` is `out`, and the list that a function gives is not held to both sides as the fields that rows
 *   take are, since `RowQuery` hands `S` on and takes rows of narrower types for rows of wider ones, while two
 *   fields that hold the same hold one type. A function written for wider types is taken, and declaring the
 *   rows refuses two fields it tells that hold two types here.
 */
export class JoinedSides<out S extends SchemaObject, in out T extends SchemaObject> {
  same<N extends keyof FieldValuesOf<S> & string, M extends FieldJoinedWith<FieldValuesOf<T>, FieldValuesOf<S>[N]>>(
    field: N,
    rightField: M,
  ): SameFieldsTold {
    return new SameFieldsTold(fieldsHoldingSame(field, rightField));
  }
}

/**
 * why: the list that a function gives is held to both schemas, and not each call alone, as a field may be
 * told by a method of other rows or kept from another list. The calls are held as well, so that a name
 * that does not fit is refused where it is written.
 */
export type TakenFieldFitting<S extends SchemaObject, T extends SchemaObject> =
  | {
      [N in keyof FieldValuesOf<T> & string]: readonly [
        N,
        { readonly take: "field"; readonly name: FieldGiving<FieldValuesOf<S>, FieldValuesOf<T>[N]> },
      ];
    }[keyof FieldValuesOf<T> & string]
  | {
      [N in keyof FieldValuesOf<T> & string]: {
        [K in keyof FieldValuesOf<S> & string]: readonly [
          N,
          {
            readonly take: "fieldAt";
            readonly link: K;
            readonly name: FieldGivingAt<FieldValuesOf<S>, K, FieldValuesOf<T>[N]>;
          },
        ];
      }[keyof FieldValuesOf<S> & string];
    }[keyof FieldValuesOf<T> & string]
  | readonly [FieldTaking<FieldValuesOf<T>, LinkValue<DataObject<S>>>, { readonly take: "link" }];

/**
 * why: each field is told what it takes in a call of its own and not under a key of one object, since
 * the types check a name that is given alone against the fields of the schema, and let an object
 * have keys that the schema has not.
 */
export class TakenFields<S extends SchemaObject, T extends SchemaObject> {
  field<N extends keyof FieldValuesOf<T> & string, M extends FieldGiving<FieldValuesOf<S>, FieldValuesOf<T>[N]>>(
    rowField: N,
    field: M,
  ): readonly [N, { readonly take: "field"; readonly name: M }] {
    return [rowField, { take: "field", name: field }];
  }

  fieldAt<
    N extends keyof FieldValuesOf<T> & string,
    K extends keyof FieldValuesOf<S> & string,
    M extends FieldGivingAt<FieldValuesOf<S>, K, FieldValuesOf<T>[N]>,
  >(rowField: N, link: K, field: M): readonly [N, { readonly take: "fieldAt"; readonly link: K; readonly name: M }] {
    return [rowField, { take: "fieldAt", link, name: field }];
  }

  link<N extends FieldTaking<FieldValuesOf<T>, LinkValue<DataObject<S>>>>(
    rowField: N,
  ): readonly [N, { readonly take: "link" }] {
    return [rowField, { take: "link" }];
  }
}

/** why: the members are taken whole and not each of a union apart, as members of two kinds are of the class common to both. */
export type QueryOf<M extends Blob> = [M] extends [DataObject<infer S extends SchemaObject>]
  ? RowQuery<S>
  : [M] extends [TaggedObject]
    ? ObjectQuery
    : Query;

export const membersTold = (query: Query): string => {
  if (query instanceof RowQuery) return `rows of ${query.rowSchema.title}`;
  return query instanceof ObjectQuery ? "objects" : "blobs";
};

export const isRowQuery = (query: Query): query is RowQuery<SchemaObject> => query instanceof RowQuery;

export function requireRowQuery(query: Query): asserts query is RowQuery<SchemaObject> {
  if (!isRowQuery(query)) throw new Error(`the members are ${membersTold(query)}, which hold no fields`);
}

export function queryOfType(memberType: MemberType, node: QueryNode): Query {
  if (memberType instanceof RowType) return new RowQuery(node, memberType.rowSchema);
  return memberType instanceof ObjectType ? new ObjectQuery(node) : new Query(node);
}

export function queryLike(query: Query, node: QueryNode): Query {
  if (query instanceof RowQuery) return new RowQuery(node, query.rowSchema);
  return query instanceof ObjectQuery ? new ObjectQuery(node) : new Query(node);
}
