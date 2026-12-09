import type { EncodedObject, LinkValue, Schema, ValueMap } from "@estoc/object";
import {
  type ComparedValue,
  type EntryData,
  type FieldGiving,
  type FieldTaking,
  type JoinReach,
  linksAt,
  type MemberOf,
  type MembersExpression,
  type OrderedRowData,
  type RowsExpression,
  rowsJoinedAt,
  rowsLinkedAt,
  rowsOfFunction,
  rowsOfSchema,
  rowsOrderedBy,
  rowsUnion,
  rowsWhere,
  rowsWithin,
  TakenFields,
} from "./expression.ts";
import type { NamedFunction } from "./named-function.ts";

/** why: links are compared as addresses, so a link is compared with one that is said to link to anything. */
export type ValueComparedWith<T> = T extends LinkValue<unknown> ? LinkValue<unknown> : Extract<T, ComparedValue>;

export type LinkedRow<N extends string> = Readonly<Record<N, LinkValue<unknown>>>;

/** why: asked of the link and not of `FieldGiving` over what it leads to, which takes any name where the link leads to no rows. */
export type FieldGivingAt<F extends ValueMap, K extends keyof F, T> =
  F[K] extends LinkValue<EncodedObject<infer L extends ValueMap>> ? FieldGiving<L, T> : never;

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

  /**
   * why: rows that hold the same under each field of `by` go by their other fields, in the order the
   * names are written to the schema, and then by their links, so no two rows are at one index.
   */
  orderedBy<N extends keyof F & string>(...by: readonly N[]): Rows<OrderedRowData<F>> {
    return new Rows(rowsOrderedBy(this.expression, by));
  }

  union(...others: readonly Rows<F>[]): Rows<F> {
    return new Rows(rowsUnion([this.expression, ...others.map(({ expression }) => expression)]));
  }

  rowsJoinedAt<N extends string, C extends Rows<ValueMap> | Links>(
    this: Rows<F & LinkedRow<N>>,
    field: N,
    right: C,
  ): Rows<EntryData<F, MemberOf<C>>> {
    return entriesOf(this, field, "itself", right);
  }

  rowsJoinedAtLinksOf<N extends string, C extends Rows<ValueMap> | Links>(
    this: Rows<F & LinkedRow<N>>,
    field: N,
    right: C,
  ): Rows<EntryData<F, MemberOf<C>>> {
    return entriesOf(this, field, "links", right);
  }

  rowsJoinedAtClosureOf<N extends string, C extends Rows<ValueMap> | Links>(
    this: Rows<F & LinkedRow<N>>,
    field: N,
    right: C,
  ): Rows<EntryData<F, MemberOf<C>>> {
    return entriesOf(this, field, "closure", right);
  }

  /**
   * must: take no object linked to for the store's own because the rows are, since a statement that
   * the store recorded may link to what a stranger sent. Where it has to be a statement of the
   * store, ask whether a Record links to it.
   */
  linksAt<N extends string>(this: Rows<LinkedRow<N>>, field: N): Links {
    return new Links(linksAt(this.expression, field));
  }
}

export class Links {
  readonly members: MembersExpression;

  constructor(members: MembersExpression) {
    this.members = members;
  }

  rowsOf<F extends ValueMap>(rowSchema: Schema<F>): Rows<F> {
    return new Rows(rowsOfSchema(this.members, rowSchema));
  }

  rowsOfFunction<F extends ValueMap>(named: NamedFunction<F>): Rows<F> {
    return new Rows(rowsOfFunction(this.members, named));
  }
}

function entriesOf<F extends ValueMap, C extends Rows<ValueMap> | Links>(
  left: Rows<F>,
  field: string,
  reach: JoinReach,
  right: C,
): Rows<EntryData<F, MemberOf<C>>> {
  const joined = rowsJoinedAt(left.expression, field, reach, right instanceof Rows ? right.expression : right.members);
  // why: the compiler works out what a member is of the two classes together, and so of neither.
  return new Rows(joined) as Rows<EntryData<F>> as Rows<EntryData<F, MemberOf<C>>>;
}

/** must: a blob may be an attachment or what a stranger sent as well as an object of the store's own. */
export const heldBlobs: Links = new Links({ of: "blobs" });
