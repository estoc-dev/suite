import type { EncodedObject, LinkValue, Schema, ValueMap } from "@estoc/object";
import {
  type ComparedValue,
  type FieldGiving,
  type FieldTaking,
  linksAt,
  type MembersExpression,
  type RowsExpression,
  rowsOfSchema,
  rowsUnion,
  rowsWhere,
  TakenFields,
} from "./expression.ts";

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

  /**
   * why: the rows are made in a step of their own and not as the last field is told what it takes,
   * since the types may see fewer fields of a schema than it has, and so cannot say which is the last.
   */
  rows(): Rows<G> {
    return new Rows(this.#taken.rowsExpression());
  }
}

export class PartialObjectRows<F extends ValueMap, G extends ValueMap> extends PartialRows<F, G> {
  readonly #taken: TakenFields<RowsExpression<F>, G>;

  constructor(taken: TakenFields<RowsExpression<F>, G>) {
    super(taken);
    this.#taken = taken;
  }

  override field<N extends keyof G & string, M extends FieldGiving<F, G[N]>>(
    rowField: N,
    field: M,
  ): PartialObjectRows<F, G> {
    return new PartialObjectRows(this.#taken.takingField(rowField, field));
  }

  link<N extends FieldTaking<G, LinkValue<EncodedObject<F>>>>(rowField: N): PartialObjectRows<F, G> {
    return new PartialObjectRows(this.#taken.takingLink(rowField));
  }
}

/** why: links are compared as addresses, so a link is compared with one that is said to link to anything. */
export type ValueComparedWith<T> = T extends LinkValue<unknown> ? LinkValue<unknown> : Extract<T, ComparedValue>;

export type LinkedRow<N extends string> = Readonly<Record<N, LinkValue<unknown>>>;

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
    return new PartialRows(new TakenFields(this.expression, rowSchema));
  }

  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): Rows<F> {
    return new Rows(rowsWhere(this.expression, field, value));
  }

  /**
   * why: it gives no `ObjectRows` where each of those put together is one, since a method that took
   * those alone would still be given other rows through the type `Rows`. The link of each is taken
   * before they are put together, which gives the same rows.
   */
  union(...others: readonly Rows<F>[]): Rows<F> {
    return new Rows(rowsUnion([this.expression, ...others.map(({ expression }) => expression)]));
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

/** why: set apart from rows that are taken of others, since the store may hold no blob of such a row, so its link is not taken. */
export class ObjectRows<F extends ValueMap> extends Rows<F> {
  override rowsTaking<G extends ValueMap>(rowSchema: Schema<G>): PartialObjectRows<F, G> {
    return new PartialObjectRows(new TakenFields(this.expression, rowSchema));
  }

  override rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): ObjectRows<F> {
    return new ObjectRows(rowsWhere(this.expression, field, value));
  }
}

export class Links {
  readonly #members: MembersExpression;

  constructor(members: MembersExpression) {
    this.#members = members;
  }

  rowsOf<F extends ValueMap>(rowSchema: Schema<F>): ObjectRows<F> {
    return new ObjectRows(rowsOfSchema(this.#members, rowSchema));
  }
}

/** must: a blob may be an attachment or what a stranger sent as well as an object of the store's own. */
export const heldBlobs: Links = new Links({ of: "blobs" });
