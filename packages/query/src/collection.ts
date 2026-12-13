import type { Bytes, LinkValue, SchemaObject, SetValue, TypedObject, UntypedObject, ValueMap } from "@estoc/object";
import { recordSchema } from "@estoc/store";
import { heldBlobRows, type LinkData, type PlacedBlobData, placedBlobRows } from "./blob-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { rowsOfEachGroup } from "./groups.ts";
import {
  fieldsHoldingSame,
  type JoinedRowData,
  type LeftJoinedRowData,
  rowsJoinedAt,
  rowsJoinedAtClosureOf,
  rowsJoinedAtLinksOf,
  rowsJoinedWhere,
  rowsLeftJoinedWhere,
  type SameFields,
} from "./joins.ts";
import { rowsAtMost, rowsLacking, rowsUnion, rowsWhere, rowsWithin } from "./kept-rows.ts";
import { type HeldObjectData, heldObjectOfObject, objectOfBlob, rowOfSchema } from "./member-functions.ts";
import { rowSchemaOf } from "./members.ts";
import { membersOf } from "./members-of.ts";
import type { NamedFunction } from "./named-function.ts";
import { type OrderedRowData, type OrderingField, rowsOrderedBy } from "./ordering.ts";
import { linkRows, rowsOfFunction } from "./rows-of-links.ts";
import { linkedRowsAt, linksAt, rowsTaking } from "./taken-fields.ts";
import { type LinkedByItemsAt, rowsUnnestedAt, type UnnestedRowData } from "./unnesting.ts";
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
 * - why: the variance is written out, since `F` and `G` stand only in the bounds of `same`, which the
 *   compiler does not compare, and a function written for sides of other fields would be taken.
 * - why: `F` is `out`, and the list that a function gives is not held to both sides as the fields that rows
 *   take are, since `Rows` hands `F` on and takes rows of narrower types for rows of wider ones, while two
 *   fields that hold the same hold one type. A function written for wider types is taken, and declaring the
 *   rows refuses two fields it tells that hold two types here.
 */
export class JoinedSides<out F extends ValueMap, in out G extends ValueMap> {
  same<N extends keyof F & string, M extends FieldJoinedWith<G, F[N]>>(field: N, rightField: M): SameFieldsTold {
    return new SameFieldsTold(fieldsHoldingSame(field, rightField));
  }
}

/**
 * why: the list that a function gives is held to both schemas, and not each call alone, as a field may be
 * told by a method of other rows or kept from another list. The calls are held as well, so that a name
 * that does not fit is refused where it is written.
 */
type TakenFieldFitting<F extends ValueMap, G extends ValueMap> =
  | {
      [N in keyof G & string]: readonly [N, { readonly take: "field"; readonly name: FieldGiving<F, G[N]> }];
    }[keyof G & string]
  | {
      [N in keyof G & string]: {
        [K in keyof F & string]: readonly [
          N,
          { readonly take: "fieldAt"; readonly link: K; readonly name: FieldGivingAt<F, K, G[N]> },
        ];
      }[keyof F & string];
    }[keyof G & string]
  | readonly [FieldTaking<G, LinkValue<TypedObject<F>>>, { readonly take: "link" }];

/**
 * why: each field is told what it takes in a call of its own and not under a key of one object, since
 * the types check a name that is given alone against the fields of the schema, and let an object
 * have keys that the schema has not.
 */
export class TakenFields<F extends ValueMap, G extends ValueMap> {
  field<N extends keyof G & string, M extends FieldGiving<F, G[N]>>(
    rowField: N,
    field: M,
  ): readonly [N, { readonly take: "field"; readonly name: M }] {
    return [rowField, { take: "field", name: field }];
  }

  fieldAt<N extends keyof G & string, K extends keyof F & string, M extends FieldGivingAt<F, K, G[N]>>(
    rowField: N,
    link: K,
    field: M,
  ): readonly [N, { readonly take: "fieldAt"; readonly link: K; readonly name: M }] {
    return [rowField, { take: "fieldAt", link, name: field }];
  }

  link<N extends FieldTaking<G, LinkValue<TypedObject<F>>>>(rowField: N): readonly [N, { readonly take: "link" }] {
    return [rowField, { take: "link" }];
  }
}

/**
 * - why: it is bound to no store, so a module declares the members it reads with no queryable at hand.
 * - why: one class for members of each kind, as a member is one blob read as bytes, as an object or as a row
 *   of a schema, and a collection of narrower members is taken for one of wider ones.
 * - must: make one of an expression whose members are of `M` or narrower, as the expression is asked which
 *   members it holds and the type is not.
 */
export class Collection<out M extends Bytes<unknown>> {
  readonly expression: RowsExpression;

  constructor(expression: RowsExpression) {
    this.expression = expression;
  }

  rowSchema<F extends ValueMap>(this: Rows<F>): SchemaObject<F> {
    // why: the methods here work out the types of the fields, and the expression has no type parameter
    // that holds them.
    return rowSchemaOf(this.expression.members) as SchemaObject<F>;
  }

  rowsTaking<F extends ValueMap, G extends ValueMap>(
    this: Rows<F>,
    rowSchema: SchemaObject<G>,
    takenFieldsOf: (fields: TakenFields<F, G>) => readonly [TakenFieldFitting<F, G>, ...TakenFieldFitting<F, G>[]],
  ): Rows<G> {
    return new Collection(rowsTaking(this.expression, rowSchema, takenFieldsOf(new TakenFields())));
  }

  rowsWhere<F extends ValueMap, N extends keyof F & string>(
    this: Rows<F>,
    field: N,
    value: ValueComparedWith<F[N]>,
  ): Rows<F> {
    return new Collection(rowsWhere(this.expression, field, value));
  }

  /** why: `start` is within the range and `end` is not, so the ranges of one length that follow each other hold each row once. */
  rowsWithin<F extends ValueMap, N extends FieldGiving<F, number>>(
    this: Rows<F>,
    field: N,
    start: number,
    end: number,
  ): Rows<F> {
    return new Collection(rowsWithin(this.expression, field, start, end));
  }

  rowsAtMost<F extends ValueMap, N extends keyof F & string, K extends FieldOrderedWith<F, F[N]>>(
    this: Rows<F>,
    field: N,
    boundField: K,
  ): Rows<F> {
    return new Collection(rowsAtMost(this.expression, field, boundField));
  }

  rowsLacking<F extends ValueMap, N extends OptionalField<F>>(this: Rows<F>, field: N): Rows<F> {
    return new Collection(rowsLacking(this.expression, field));
  }

  orderedBy<F extends ValueMap, N extends keyof F & string>(
    this: Rows<F>,
    ...by: readonly OrderingField<N>[]
  ): Rows<OrderedRowData<F>> {
    return new Collection(rowsOrderedBy(this.expression, by));
  }

  rowsUnnestedAt<F extends ValueMap, N extends FieldGiving<F, readonly LinkValue<unknown>[]>>(
    this: Rows<F>,
    field: N,
  ): Rows<UnnestedRowData<F, LinkedByItemsAt<F, N>>> {
    return new Collection(rowsUnnestedAt(this.expression, field));
  }

  union(...others: readonly Collection<M>[]): Collection<M> {
    return new Collection(rowsUnion([this.expression, ...others.map(({ expression }) => expression)]));
  }

  groupedBy<F extends ValueMap, N extends FieldGiving<F, ComparedValue>>(this: Rows<F>, field: N): GroupedRows<F> {
    return new GroupedRows(this.expression, field);
  }

  rowsJoinedAt<F extends ValueMap, N extends LinkedField<F>, R extends Bytes<unknown>>(
    this: Rows<F>,
    field: N,
    right: Collection<R>,
  ): Rows<JoinedRowData<F, R>> {
    return new Collection(rowsJoinedAt(this.expression, field, right.expression));
  }

  rowsJoinedAtLinksOf<F extends ValueMap, N extends LinkedField<F>>(
    this: Rows<F>,
    field: N,
  ): Rows<JoinedRowData<F, unknown>> {
    return new Collection(rowsJoinedAtLinksOf(this.expression, field));
  }

  rowsJoinedAtClosureOf<F extends ValueMap, N extends LinkedField<F>>(
    this: Rows<F>,
    field: N,
  ): Rows<JoinedRowData<F, unknown>> {
    return new Collection(rowsJoinedAtClosureOf(this.expression, field));
  }

  rowsJoinedWhere<F extends ValueMap, G extends ValueMap>(
    this: Rows<F>,
    right: Rows<G>,
    sameFieldsOf: (sides: JoinedSides<F, G>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<JoinedRowData<F, TypedObject<G>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return new Collection(rowsJoinedWhere(this.expression, right.expression, same));
  }

  rowsLeftJoinedWhere<F extends ValueMap, G extends ValueMap>(
    this: Rows<F>,
    right: Rows<G>,
    sameFieldsOf: (sides: JoinedSides<F, G>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<LeftJoinedRowData<F, TypedObject<G>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return new Collection(rowsLeftJoinedWhere(this.expression, right.expression, same));
  }

  /**
   * - why: blobs whatever the schema says the field links to, as a stranger writes an object that links to
   *   any blob under any field. The members are told as rows by `rowsLinkedAt`, where the expression tells them.
   * - must: take no object linked to for the store's own because the rows are, since a statement that
   *   the store recorded may link to what a stranger sent. Where it has to be a statement of the
   *   store, ask whether a Record links to it.
   */
  linksAt<F extends ValueMap, N extends LinkedField<F>>(this: Rows<F>, field: N): Collection<Bytes<unknown>> {
    return new Collection(linksAt(this.expression, field));
  }

  rowsLinkedAt<F extends ValueMap, N extends FieldGiving<F, LinkValue<Bytes<unknown>>>>(
    this: Rows<F>,
    field: N,
  ): Collection<MemberLinkedBy<F[N]>> {
    return new Collection(linkedRowsAt(this.expression, field));
  }

  rowsOf<G extends ValueMap>(rowSchema: SchemaObject<G>): Rows<G> {
    return new Collection(membersOf(this.expression, rowOfSchema(rowSchema)));
  }

  rowsOfFunction<G extends ValueMap>(namedFunction: NamedFunction<G>): Rows<G> {
    return new Collection(rowsOfFunction(this.expression, namedFunction));
  }

  objects(): Collection<UntypedObject> {
    return new Collection(membersOf(this.expression, objectOfBlob));
  }

  objectRows(this: Collection<UntypedObject>): Rows<HeldObjectData> {
    return new Collection(membersOf(this.expression, heldObjectOfObject));
  }

  linkRows(): Rows<LinkData<M>> {
    return new Collection(linkRows(this.expression));
  }
}

export type Rows<F extends ValueMap> = Collection<TypedObject<F>>;

export class GroupedRows<F extends ValueMap> {
  readonly #rows: RowsExpression;
  readonly #field: string;

  constructor(rows: RowsExpression, field: string) {
    this.#rows = rows;
    this.#field = field;
  }

  /**
   * must: `membersGivenOf` declares what is given of any one group, of the rows it is handed, since it is
   * called once as the rows are declared and for no group in turn.
   */
  rowsOfEachGroup<M extends Bytes<unknown>>(membersGivenOf: (group: Rows<F>) => Collection<M>): Collection<M> {
    return new Collection(
      rowsOfEachGroup(this.#rows, this.#field, (group) => membersGivenOf(new Collection(group)).expression),
    );
  }
}

/** must: a blob may be an attachment or what a stranger sent as well as an object of the store's own. */
export const heldBlobs: Collection<Bytes<unknown>> = new Collection(heldBlobRows);

/**
 * must: take no blob for an object of the schema it names, nor for one of the store's own, since anyone
 * can send a bundle with any blob in it.
 */
export const placedBlobs: Rows<PlacedBlobData> = new Collection(placedBlobRows);

/**
 * must: take no object for one that fits the schema it names, nor for one of the store's own, since
 * anyone can send a bundle with an object of any schema in it.
 */
export const heldObjects: Collection<UntypedObject> = heldBlobs.objects();

export const recordedStatements: Collection<Bytes<unknown>> = heldBlobs.rowsOf(recordSchema).linksAt("object");
