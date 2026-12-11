import type { EncodedObject, LinkValue, Schema, SetValue, ValueMap } from "@estoc/object";
import { recordSchema } from "@estoc/store";
import { type LinkData, linkSchema, type PlacedBlobData, placedBlobSchema } from "./blob-rows.ts";
import { type RowsExpression, rowsLinkedAt } from "./expression.ts";
import { rowsOfEachGroup } from "./groups.ts";
import { type ItemData, type LinkedByItemsAt, rowsOfItemsAt } from "./items.ts";
import {
  type EntryData,
  type FieldsJoined,
  type LeftJoinedEntryData,
  rowsJoinedAt,
  rowsJoinedWhere,
  rowsLeftJoinedWhere,
  rowsReached,
} from "./joins.ts";
import { rowsAtMost, rowsLacking, rowsUnion, rowsWhere, rowsWithin } from "./kept-rows.ts";
import type { NamedFunction } from "./named-function.ts";
import { type OrderedRowData, type OrderingField, rowsOrderedBy } from "./ordering.ts";
import type { ComparedValue } from "./row-fields.ts";
import { type HeldObjectData, rowsOfFunction, rowsOfObjects, rowsOfSchema } from "./rows-of-links.ts";
import { linksAt, TakenFields } from "./taken-fields.ts";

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
 * why: each two fields that hold the same are told in a call of their own, as each field that rows take
 * is, and the entries are made once one is told, so no rows are joined where nothing is compared.
 */
export class PartialEntries<F extends ValueMap, G extends ValueMap, C> {
  readonly #entriesWhere: (same: FieldsJoined) => C;
  readonly #same: FieldsJoined;

  constructor(entriesWhere: (same: FieldsJoined) => C, same: FieldsJoined) {
    this.#entriesWhere = entriesWhere;
    this.#same = same;
  }

  same<N extends keyof F & string, M extends FieldJoinedWith<G, F[N]>>(
    field: N,
    rightField: M,
  ): PartialEntries<F, G, C> {
    return new PartialEntries(this.#entriesWhere, [...this.#same, [field, rightField]]);
  }

  rows(): C {
    return this.#entriesWhere(this.#same);
  }
}

/** must: `entriesWhere` gives the entries of rows of `F` on the left and rows of `G` on the right. */
export class JoinedSides<F extends ValueMap, G extends ValueMap, C> {
  readonly #entriesWhere: (same: FieldsJoined) => C;

  constructor(entriesWhere: (same: FieldsJoined) => C) {
    this.#entriesWhere = entriesWhere;
  }

  same<N extends keyof F & string, M extends FieldJoinedWith<G, F[N]>>(
    field: N,
    rightField: M,
  ): PartialEntries<F, G, C> {
    return new PartialEntries(this.#entriesWhere, [[field, rightField]]);
  }
}

/**
 * why: each field is told what it takes in a call of its own and not under a key of one object, since
 * the types check a name that is given alone against the fields of the schema, and let an object
 * have keys that the schema has not.
 */
export class PartialRows<F extends ValueMap, G extends ValueMap> {
  readonly #taken: TakenFields<RowsExpression<F>, G>;

  constructor(taken: TakenFields<RowsExpression<F>, G>) {
    this.#taken = taken;
  }

  field<N extends keyof G & string, M extends FieldGiving<F, G[N]>>(rowField: N, field: M): PartialRows<F, G> {
    return new PartialRows(this.#taken.takingField(rowField, field));
  }

  fieldAt<N extends keyof G & string, K extends keyof F & string, M extends FieldGivingAt<F, K, G[N]>>(
    rowField: N,
    link: K,
    field: M,
  ): PartialRows<F, G> {
    return new PartialRows(this.#taken.takingFieldAt(rowField, link, field));
  }

  link<N extends FieldTaking<G, LinkValue<EncodedObject<F>>>>(rowField: N): PartialRows<F, G> {
    return new PartialRows(this.#taken.takingLink(rowField));
  }

  /**
   * why: the rows are made in a step of their own and not as the last field is told what it takes,
   * since the types may see fewer fields of a schema than it has, and so cannot say which is the last.
   */
  rows(): Rows<G> {
    return new Rows(this.#taken.rowsExpression());
  }
}

/** why: it is bound to no store, so a module declares the rows it reads with no queryable at hand. */
export class Rows<F extends ValueMap> {
  readonly expression: RowsExpression<F>;

  constructor(expression: RowsExpression<F>) {
    this.expression = expression;
  }

  get rowSchema(): Schema<F> {
    return this.expression.rowSchema;
  }

  rowsTaking<G extends ValueMap>(rowSchema: Schema<G>): PartialRows<F, G> {
    const { expression } = this;
    return new PartialRows(new TakenFields(expression, rowSchema, (field) => rowsLinkedAt(expression, field)));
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

  itemsAt<N extends FieldGiving<F, readonly LinkValue<unknown>[]>>(field: N): Rows<ItemData<F, LinkedByItemsAt<F, N>>> {
    return new Rows(rowsOfItemsAt(this.expression, field));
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
  ): Rows<EntryData<F, EncodedObject<G>>> {
    return new Rows(rowsJoinedAt(this.expression, field, right.expression));
  }

  rowsJoinedAtLinksOf<N extends string>(this: Rows<F & LinkedRow<N>>, field: N): Rows<EntryData<F, unknown>> {
    return new Rows(rowsReached(this.expression, field, "links"));
  }

  rowsJoinedAtClosureOf<N extends string>(this: Rows<F & LinkedRow<N>>, field: N): Rows<EntryData<F, unknown>> {
    return new Rows(rowsReached(this.expression, field, "closure"));
  }

  rowsJoinedWhere<G extends ValueMap>(right: Rows<G>): JoinedSides<F, G, Rows<EntryData<F, EncodedObject<G>>>> {
    return new JoinedSides((same) => new Rows(rowsJoinedWhere(this.expression, right.expression, same)));
  }

  /** why: a method of its own, as each row on the left gives an entry here, and one that may leave `right` out. */
  rowsLeftJoinedWhere<G extends ValueMap>(
    right: Rows<G>,
  ): JoinedSides<F, G, Rows<LeftJoinedEntryData<F, EncodedObject<G>>>> {
    return new JoinedSides((same) => new Rows(rowsLeftJoinedWhere(this.expression, right.expression, same)));
  }

  /**
   * must: take no object linked to for the store's own because the rows are, since a statement that
   * the store recorded may link to what a stranger sent. Where it has to be a statement of the
   * store, ask whether a Record links to it.
   */
  linksAt<N extends string>(this: Rows<LinkedRow<N>>, field: N): Rows<LinkData> {
    return new Rows(linksAt(this.expression, field));
  }

  rowsOf<G extends ValueMap>(this: Rows<LinkData>, rowSchema: Schema<G>): Rows<G> {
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
