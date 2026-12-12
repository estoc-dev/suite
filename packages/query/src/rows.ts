import type { EncodedObject, LinkValue, SchemaObject, SetValue, ValueMap } from "@estoc/object";
import { recordSchema } from "@estoc/store";
import { type LinkData, linkSchema, type PlacedBlobData, placedBlobSchema } from "./blob-rows.ts";
import { type RowsExpression, rowsLinkedAt } from "./expression.ts";
import { rowsOfEachGroup } from "./groups.ts";
import {
  type FieldsJoined,
  type JoinedRowData,
  type LeftJoinedRowData,
  rowsJoinedAt,
  rowsJoinedWhere,
  rowsLeftJoinedWhere,
  rowsReached,
  type SameFields,
} from "./joins.ts";
import { rowsAtMost, rowsLacking, rowsUnion, rowsWhere, rowsWithin } from "./kept-rows.ts";
import type { NamedFunction } from "./named-function.ts";
import { type OrderedRowData, type OrderingField, rowsOrderedBy } from "./ordering.ts";
import type { ComparedValue } from "./row-fields.ts";
import { type HeldObjectData, rowsOfFunction, rowsOfObjects, rowsOfSchema } from "./rows-of-links.ts";
import { linksAt, rowsTaking } from "./taken-fields.ts";
import { type LinkedByItemsAt, rowsUnnestedAt, type UnnestedRowData } from "./unnesting.ts";

/** why: links are compared as addresses, so a link is compared with one that is said to link to anything. */
export type ValueComparedWith<T> = T extends LinkValue<unknown> ? LinkValue<unknown> : Extract<T, ComparedValue>;

export type LinkedRow<N extends string> = Readonly<Record<N, LinkValue<unknown>>>;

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
  NonNullable<F[K]> extends LinkValue<EncodedObject<infer L extends ValueMap>>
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
 * why: a class with a private field and not a pair, so that a pair written out, whose names the types
 * have not held to the fields of each side, is not taken.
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
    return new SameFieldsTold([field, rightField]);
  }
}

function fieldsJoinedOf([first, ...others]: readonly [SameFieldsTold, ...SameFieldsTold[]]): FieldsJoined {
  return [first.sameFields, ...others.map(({ sameFields }) => sameFields)];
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
  | readonly [FieldTaking<G, LinkValue<EncodedObject<F>>>, { readonly take: "link" }];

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

  link<N extends FieldTaking<G, LinkValue<EncodedObject<F>>>>(rowField: N): readonly [N, { readonly take: "link" }] {
    return [rowField, { take: "link" }];
  }
}

/** why: it is bound to no store, so a module declares the rows it reads with no queryable at hand. */
export class Rows<F extends ValueMap> {
  readonly expression: RowsExpression<F>;

  constructor(expression: RowsExpression<F>) {
    this.expression = expression;
  }

  get rowSchema(): SchemaObject<F> {
    return this.expression.rowSchema;
  }

  rowsTaking<G extends ValueMap>(
    rowSchema: SchemaObject<G>,
    takenFieldsOf: (fields: TakenFields<F, G>) => readonly [TakenFieldFitting<F, G>, ...TakenFieldFitting<F, G>[]],
  ): Rows<G> {
    const { expression } = this;
    const taken = takenFieldsOf(new TakenFields());
    return new Rows(rowsTaking(expression, rowSchema, taken, (field) => rowsLinkedAt(expression, field)));
  }

  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): Rows<F> {
    return new Rows(rowsWhere(this.expression, field, value));
  }

  /** why: `start` is within the range and `end` is not, so the ranges of one length that follow each other hold each row once. */
  rowsWithin<N extends FieldGiving<F, number>>(field: N, start: number, end: number): Rows<F> {
    return new Rows(rowsWithin(this.expression, field, start, end));
  }

  rowsAtMost<N extends keyof F & string, M extends FieldOrderedWith<F, F[N]>>(field: N, boundField: M): Rows<F> {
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

  union(...others: readonly Rows<F>[]): Rows<F> {
    return new Rows(rowsUnion([this.expression, ...others.map(({ expression }) => expression)]));
  }

  groupedBy<N extends FieldGiving<F, ComparedValue>>(field: N): GroupedRows<F> {
    return new GroupedRows(this.expression, field);
  }

  rowsJoinedAt<N extends string, G extends ValueMap>(
    this: Rows<F & LinkedRow<N>>,
    field: N,
    right: Rows<G>,
  ): Rows<JoinedRowData<F, EncodedObject<G>>> {
    return new Rows(rowsJoinedAt(this.expression, field, right.expression));
  }

  rowsJoinedAtLinksOf<N extends string>(this: Rows<F & LinkedRow<N>>, field: N): Rows<JoinedRowData<F, unknown>> {
    return new Rows(rowsReached(this.expression, field, "links"));
  }

  rowsJoinedAtClosureOf<N extends string>(this: Rows<F & LinkedRow<N>>, field: N): Rows<JoinedRowData<F, unknown>> {
    return new Rows(rowsReached(this.expression, field, "closure"));
  }

  rowsJoinedWhere<G extends ValueMap>(
    right: Rows<G>,
    sameFieldsOf: (sides: JoinedSides<F, G>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<JoinedRowData<F, EncodedObject<G>>> {
    const same = fieldsJoinedOf(sameFieldsOf(new JoinedSides()));
    return new Rows(rowsJoinedWhere(this.expression, right.expression, same));
  }

  /** why: a method of its own, as each row on the left gives a joined row here, and one that may leave `right` out. */
  rowsLeftJoinedWhere<G extends ValueMap>(
    right: Rows<G>,
    sameFieldsOf: (sides: JoinedSides<F, G>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<LeftJoinedRowData<F, EncodedObject<G>>> {
    const same = fieldsJoinedOf(sameFieldsOf(new JoinedSides()));
    return new Rows(rowsLeftJoinedWhere(this.expression, right.expression, same));
  }

  /**
   * must: take no object linked to for the store's own because the rows are, since a statement that
   * the store recorded may link to what a stranger sent. Where it has to be a statement of the
   * store, ask whether a Record links to it.
   */
  linksAt<N extends string>(this: Rows<LinkedRow<N>>, field: N): Rows<LinkData> {
    return new Rows(linksAt(this.expression, field));
  }

  rowsOf<G extends ValueMap>(this: Rows<LinkData>, rowSchema: SchemaObject<G>): Rows<G> {
    return new Rows(rowsOfSchema(this.expression, rowSchema));
  }

  rowsOfFunction<G extends ValueMap>(this: Rows<LinkData>, namedFunction: NamedFunction<G>): Rows<G> {
    return new Rows(rowsOfFunction(this.expression, namedFunction));
  }

  rowsOfObjects(this: Rows<LinkData>): Rows<HeldObjectData> {
    return new Rows(rowsOfObjects(this.expression));
  }
}

export class GroupedRows<F extends ValueMap> {
  readonly #rows: RowsExpression<F>;
  readonly #field: string;

  constructor(rows: RowsExpression<F>, field: string) {
    this.#rows = rows;
    this.#field = field;
  }

  /**
   * must: `rowsGivenOf` declares what is given of any one group, of the rows it is handed, since it is
   * called once as the rows are declared and for no group in turn.
   */
  rowsOfEachGroup<G extends ValueMap>(rowsGivenOf: (group: Rows<F>) => Rows<G>): Rows<G> {
    return new Rows(
      rowsOfEachGroup<RowsExpression, F, G>(
        this.#rows,
        this.#field,
        (group) => rowsGivenOf(new Rows(group)).expression,
      ),
    );
  }
}

/** must: a blob may be an attachment or what a stranger sent as well as an object of the store's own. */
export const heldBlobs: Rows<LinkData> = new Rows({ of: "heldBlobs", rowSchema: linkSchema });

/**
 * must: take no blob for an object of the schema it names, nor for one of the store's own, since anyone
 * can send a bundle with any blob in it.
 */
export const placedBlobs: Rows<PlacedBlobData> = new Rows({ of: "placedBlobs", rowSchema: placedBlobSchema });

/**
 * must: take no object for one that fits the schema it names, nor for one of the store's own, since
 * anyone can send a bundle with an object of any schema in it.
 */
export const heldObjects: Rows<HeldObjectData> = heldBlobs.rowsOfObjects();

export const recordedStatements: Rows<LinkData> = heldBlobs.rowsOf(recordSchema).linksAt("object");
