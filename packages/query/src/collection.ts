import type {
  Blob,
  DataObject,
  FieldValues,
  FieldValuesOf,
  Link,
  Reference,
  SchemaObject,
  SetValue,
  TaggedObject,
} from "@estoc/object";
import { Blobs, type ClassOf, type MemberOf } from "./blobs.ts";
import type { CollectionQuery } from "./collection-query.ts";
import { fieldsHoldingSame, type SameFields } from "./joins.ts";
import { type MemberType, ObjectType, RowType } from "./member-type.ts";
import { Objects } from "./objects.ts";
import { Rows } from "./rows.ts";
import type { ComparedValue } from "./value-objects.ts";

// why: the other modules import the classes from here and not from blobs.ts or objects.ts. The imports of each of
// those lead to the module that extends its class, so a module that imports one of them first has the class
// extended before it is declared.
export { Blobs, type ClassOf, type MemberOf, Objects, Rows };

/** why: links are compared as addresses, so a field that holds a link is compared with the link of any blob. */
export type ValueComparedWith<T> = T extends Reference<unknown> ? Link<unknown> : Extract<T, ComparedValue>;

export type LinkedField<F extends FieldValues> = FieldGiving<F, Reference<unknown>>;

export type MemberLinkedBy<T> = T extends Reference<infer M extends Blob> ? M : never;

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
  NonNullable<F[K]> extends Reference<DataObject<infer L extends SchemaObject>>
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

type ItemOrdered<T> = T extends Reference<unknown> ? Reference<unknown> : T;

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
 *   take are, since `Rows` hands `S` on and takes rows of narrower types for rows of wider ones, while two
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
  | readonly [FieldTaking<FieldValuesOf<T>, Reference<DataObject<S>>>, { readonly take: "link" }];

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

  link<N extends FieldTaking<FieldValuesOf<T>, Reference<DataObject<S>>>>(
    rowField: N,
  ): readonly [N, { readonly take: "link" }] {
    return [rowField, { take: "link" }];
  }
}

/** why: the members are taken whole and not each of a union apart, as members of two kinds are of the class common to both. */
export type CollectionOf<M extends Blob> = [M] extends [DataObject<infer S extends SchemaObject>]
  ? Rows<S>
  : [M] extends [TaggedObject]
    ? Objects
    : Blobs;

export const membersTold = (collection: Blobs): string => {
  if (collection instanceof Rows) return `rows of ${collection.rowSchema.title}`;
  return collection instanceof Objects ? "objects" : "blobs";
};

export const isRows = (collection: Blobs): collection is Rows<SchemaObject> => collection instanceof Rows;

export function requireRows(collection: Blobs): asserts collection is Rows<SchemaObject> {
  if (!isRows(collection)) throw new Error(`the members are ${membersTold(collection)}, which hold no fields`);
}

export function collectionOfType(memberType: MemberType, query: CollectionQuery): Blobs {
  if (memberType instanceof RowType) return new Rows(query, memberType.rowSchema);
  return memberType instanceof ObjectType ? new Objects(query) : new Blobs(query);
}

export function collectionLike(collection: Blobs, query: CollectionQuery): Blobs {
  if (collection instanceof Rows) return new Rows(query, collection.rowSchema);
  return collection instanceof Objects ? new Objects(query) : new Blobs(query);
}
