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
import { linkRows, rowsOfFunction } from "./rows-of-collection.ts";
import { linkedRowsAt, membersLinkedAt, rowsTaking } from "./taken-fields.ts";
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

declare const memberType: unique symbol;

declare const classType: unique symbol;

type MemberOf<C extends Blobs> = C[typeof memberType];

/**
 * - why: the class and not `C`, as `C` may tell more of a collection than its class does, such as which
 *   expression it is of, and a collection made of it is of another expression.
 * - why: a field and not `CollectionOf<MemberOf<C>>`, as the types work out a field of a type parameter by its
 *   constraint and leave a conditional type of it unresolved.
 */
type ClassOf<C extends Blobs> = C[typeof classType];

/** why: the members are taken whole and not each of a union apart, as members of two kinds are of the class common to both. */
type CollectionOf<M extends Bytes<unknown>> = [M] extends [TypedObject<infer G extends ValueMap>]
  ? Rows<G>
  : [M] extends [UntypedObject]
    ? Objects
    : Blobs;

/**
 * - why: it is bound to no store, so a module declares the members it reads with no queryable at hand.
 * - why: a class for members of each kind and not a type parameter of one class, as a type parameter is erased
 *   at run time: one class would hold the methods that read fields on blobs as well, and each of them would
 *   refuse blobs on its own.
 * - must: make one of an expression whose members are of the class or narrower, as the expression is asked
 *   which members it holds and the class is not.
 */
export class Blobs {
  // why: under symbols that are not exported, as the fields tell the types what the members and the class are,
  // and hold nothing to read.
  declare readonly [memberType]: Bytes<unknown>;
  declare readonly [classType]: Blobs;
  readonly expression: RowsExpression;

  constructor(expression: RowsExpression) {
    this.expression = expression;
  }

  union<C extends Blobs>(this: C, ...others: readonly C[]): ClassOf<C> {
    // why: each collection put together is of the class of `C` or narrower, and so is the class common to them,
    // which the types do not work out.
    return collectionOf(rowsUnion([this.expression, ...others.map(({ expression }) => expression)])) as ClassOf<C>;
  }

  rowsOf<G extends ValueMap>(rowSchema: SchemaObject<G>): Rows<G> {
    return new Rows(membersOf(this.expression, rowOfSchema(rowSchema)));
  }

  rowsOfFunction<G extends ValueMap>(namedFunction: NamedFunction<G>): Rows<G> {
    return new Rows(rowsOfFunction(this.expression, namedFunction));
  }

  objects(): Objects {
    return new Objects(membersOf(this.expression, objectOfBlob));
  }

  linkRows(): Rows<LinkData<MemberOf<this>>> {
    return new Rows(linkRows(this.expression));
  }
}

export class Objects extends Blobs {
  declare readonly [memberType]: UntypedObject;
  declare readonly [classType]: Objects;

  objectRows(): Rows<HeldObjectData> {
    return new Rows(membersOf(this.expression, heldObjectOfObject));
  }
}

export class Rows<out F extends ValueMap> extends Objects {
  declare readonly [memberType]: TypedObject<F>;
  declare readonly [classType]: Rows<F>;
  readonly rowSchema: SchemaObject<F>;

  constructor(expression: RowsExpression) {
    super(expression);
    // why: the methods here work out the types of the fields, and the expression has no type parameter that
    // holds them.
    this.rowSchema = rowSchemaOf(expression.members) as SchemaObject<F>;
  }

  rowsTaking<G extends ValueMap>(
    rowSchema: SchemaObject<G>,
    takenFieldsOf: (fields: TakenFields<F, G>) => readonly [TakenFieldFitting<F, G>, ...TakenFieldFitting<F, G>[]],
  ): Rows<G> {
    return new Rows(rowsTaking(this.expression, rowSchema, takenFieldsOf(new TakenFields())));
  }

  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): Rows<F> {
    return new Rows(rowsWhere(this.expression, field, value));
  }

  /** why: `start` is within the range and `end` is not, so the ranges of one length that follow each other hold each row once. */
  rowsWithin<N extends FieldGiving<F, number>>(field: N, start: number, end: number): Rows<F> {
    return new Rows(rowsWithin(this.expression, field, start, end));
  }

  rowsAtMost<N extends keyof F & string, K extends FieldOrderedWith<F, F[N]>>(field: N, boundField: K): Rows<F> {
    return new Rows(rowsAtMost(this.expression, field, boundField));
  }

  rowsLacking<N extends OptionalField<F>>(field: N): Rows<F> {
    return new Rows(rowsLacking(this.expression, field));
  }

  orderedBy<N extends keyof F & string>(...by: readonly OrderingField<N>[]): Rows<OrderedRowData<F>> {
    return new Rows(rowsOrderedBy(this.expression, by));
  }

  rowsUnnestedAt<N extends FieldGiving<F, readonly LinkValue<unknown>[]>>(
    field: N,
  ): Rows<UnnestedRowData<F, LinkedByItemsAt<F, N>>> {
    return new Rows(rowsUnnestedAt(this.expression, field));
  }

  groupedBy<N extends FieldGiving<F, ComparedValue>>(field: N): GroupedRows<F> {
    return new GroupedRows(this.expression, field);
  }

  rowsJoinedAt<N extends LinkedField<F>, R extends Blobs>(field: N, right: R): Rows<JoinedRowData<F, MemberOf<R>>> {
    return new Rows(rowsJoinedAt(this.expression, field, right.expression));
  }

  rowsJoinedAtLinksOf<N extends LinkedField<F>>(field: N): Rows<JoinedRowData<F, unknown>> {
    return new Rows(rowsJoinedAtLinksOf(this.expression, field));
  }

  rowsJoinedAtClosureOf<N extends LinkedField<F>>(field: N): Rows<JoinedRowData<F, unknown>> {
    return new Rows(rowsJoinedAtClosureOf(this.expression, field));
  }

  rowsJoinedWhere<G extends ValueMap>(
    right: Rows<G>,
    sameFieldsOf: (sides: JoinedSides<F, G>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<JoinedRowData<F, TypedObject<G>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return new Rows(rowsJoinedWhere(this.expression, right.expression, same));
  }

  rowsLeftJoinedWhere<G extends ValueMap>(
    right: Rows<G>,
    sameFieldsOf: (sides: JoinedSides<F, G>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<LeftJoinedRowData<F, TypedObject<G>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return new Rows(rowsLeftJoinedWhere(this.expression, right.expression, same));
  }

  /**
   * - why: blobs whatever the schema says the field links to, as a stranger writes an object that links to
   *   any blob under any field. The members are told as rows by `rowsLinkedAt`, where the expression tells them.
   * - must: take no object linked to for the store's own because the rows are, since a statement that
   *   the store recorded may link to what a stranger sent. Where it has to be a statement of the
   *   store, ask whether a Record links to it.
   */
  blobsLinkedAt<N extends LinkedField<F>>(field: N): Blobs {
    return new Blobs(membersLinkedAt(this.expression, field));
  }

  rowsLinkedAt<N extends FieldGiving<F, LinkValue<Bytes<unknown>>>>(field: N): CollectionOf<MemberLinkedBy<F[N]>> {
    // why: the class is of the members the expression tells there, and the types tell them of the field.
    return collectionOf(linkedRowsAt(this.expression, field)) as CollectionOf<MemberLinkedBy<F[N]>>;
  }
}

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
  rowsOfEachGroup<C extends Blobs>(membersGivenOf: (group: Rows<F>) => C): ClassOf<C> {
    // why: the members are those given of a group, which are of the class of `C` or narrower.
    return collectionOf(
      rowsOfEachGroup(this.#rows, this.#field, (group) => membersGivenOf(new Rows(group)).expression),
    ) as ClassOf<C>;
  }
}

export function collectionOf(expression: RowsExpression): Blobs {
  switch (expression.members.of) {
    case "blobs":
      return new Blobs(expression);
    case "objects":
      return new Objects(expression);
    case "rows":
      return new Rows(expression);
  }
}

/** must: a blob may be an attachment or what a stranger sent as well as an object of the store's own. */
export const heldBlobs: Blobs = new Blobs(heldBlobRows);

/**
 * must: take no blob for an object of the schema it names, nor for one of the store's own, since anyone
 * can send a bundle with any blob in it.
 */
export const placedBlobs: Rows<PlacedBlobData> = new Rows(placedBlobRows);

/**
 * must: take no object for one that fits the schema it names, nor for one of the store's own, since
 * anyone can send a bundle with an object of any schema in it.
 */
export const heldObjects: Objects = heldBlobs.objects();

export const recordedStatements: Blobs = heldBlobs.rowsOf(recordSchema).blobsLinkedAt("object");
