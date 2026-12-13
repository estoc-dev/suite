import type { Bytes, LinkValue, SchemaObject, TypedObject, UntypedObject, ValueMap } from "@estoc/object";
import type { LinkData } from "./blob-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { GroupedRows } from "./groups.ts";
import {
  type JoinedRowData,
  JoinedSides,
  type LeftJoinedRowData,
  rowsJoinedAt,
  rowsJoinedAtClosureOf,
  rowsJoinedAtLinksOf,
  rowsJoinedWhere,
  rowsLeftJoinedWhere,
  type SameFieldsTold,
} from "./joins.ts";
import { rowsAtMost, rowsLacking, rowsUnion, rowsWhere, rowsWithin } from "./kept-rows.ts";
import { type HeldObjectData, heldObjectOfObject, objectOfBlob, rowOfSchema } from "./member-functions.ts";
import { membersOf } from "./members-of.ts";
import type { NamedFunction } from "./named-function.ts";
import { type OrderedRowData, type OrderingField, rowsOrderedBy } from "./ordering.ts";
import type {
  FieldGiving,
  FieldOrderedWith,
  LinkedField,
  MemberLinkedBy,
  OptionalField,
  ValueComparedWith,
} from "./row-fields.ts";
import { linkRows, rowsOfFunction } from "./rows-of-members.ts";
import { linkedRowsAt, linksAt, rowsTaking, type TakenFieldFitting, TakenFields } from "./taken-fields.ts";
import { type LinkedByItemsAt, rowsUnnestedAt, type UnnestedRowData } from "./unnesting.ts";
import type { ComparedValue } from "./value-objects.ts";

declare const memberType: unique symbol;

declare const classType: unique symbol;

export type MemberOf<C extends Blobs> = C[typeof memberType];

/**
 * - why: the class and not `C`, as `C` may tell more of a collection than its class does, such as which
 *   expression it is of, and a collection made of it is of another expression.
 * - why: a field and not `CollectionOf<MemberOf<C>>`, as the types work out a field of a type parameter by its
 *   constraint and leave a conditional type of it unresolved.
 */
export type ClassOf<C extends Blobs> = C[typeof classType];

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
 * - must: made by the kind of `expression` alone, as what it gives, since the class tells which members the
 *   expression gives and nothing checks it against them.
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
    return rowsUnion([this, ...others]).given as ClassOf<C>;
  }

  rowsOf<G extends ValueMap>(rowSchema: SchemaObject<G>): Rows<G> {
    return membersOf(this, rowOfSchema(rowSchema)).given;
  }

  rowsOfFunction<G extends ValueMap>(namedFunction: NamedFunction<G>): Rows<G> {
    return rowsOfFunction(this, namedFunction).given;
  }

  objects(): Objects {
    return membersOf(this, objectOfBlob()).given;
  }

  linkRows(): Rows<LinkData<MemberOf<this>>> {
    return linkRows(this).given;
  }
}

export class Objects extends Blobs {
  declare readonly [memberType]: UntypedObject;
  declare readonly [classType]: Objects;

  objectRows(): Rows<HeldObjectData> {
    return membersOf(this, heldObjectOfObject()).given;
  }
}

export class Rows<out F extends ValueMap> extends Objects {
  declare readonly [memberType]: TypedObject<F>;
  declare readonly [classType]: Rows<F>;
  readonly rowSchema: SchemaObject<F>;

  constructor(expression: RowsExpression, rowSchema: SchemaObject<F>) {
    super(expression);
    this.rowSchema = rowSchema;
  }

  rowsTaking<G extends ValueMap>(
    rowSchema: SchemaObject<G>,
    takenFieldsOf: (fields: TakenFields<F, G>) => readonly [TakenFieldFitting<F, G>, ...TakenFieldFitting<F, G>[]],
  ): Rows<G> {
    return rowsTaking(this, rowSchema, takenFieldsOf(new TakenFields())).given;
  }

  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): Rows<F> {
    return rowsWhere(this, field, value).given;
  }

  /** why: `start` is within the range and `end` is not, so the ranges of one length that follow each other hold each row once. */
  rowsWithin<N extends FieldGiving<F, number>>(field: N, start: number, end: number): Rows<F> {
    return rowsWithin(this, field, start, end).given;
  }

  rowsAtMost<N extends keyof F & string, K extends FieldOrderedWith<F, F[N]>>(field: N, boundField: K): Rows<F> {
    return rowsAtMost(this, field, boundField).given;
  }

  rowsLacking<N extends OptionalField<F>>(field: N): Rows<F> {
    return rowsLacking(this, field).given;
  }

  orderedBy<N extends keyof F & string>(...by: readonly OrderingField<N>[]): Rows<OrderedRowData<F>> {
    return rowsOrderedBy(this, by).given;
  }

  rowsUnnestedAt<N extends FieldGiving<F, readonly LinkValue<unknown>[]>>(
    field: N,
  ): Rows<UnnestedRowData<F, LinkedByItemsAt<F, N>>> {
    return rowsUnnestedAt(this, field).given;
  }

  groupedBy<N extends FieldGiving<F, ComparedValue>>(field: N): GroupedRows<F> {
    return new GroupedRows(this, field);
  }

  rowsJoinedAt<N extends LinkedField<F>, R extends Blobs>(field: N, right: R): Rows<JoinedRowData<F, MemberOf<R>>> {
    return rowsJoinedAt(this, field, right).given;
  }

  rowsJoinedAtLinksOf<N extends LinkedField<F>>(field: N): Rows<JoinedRowData<F, unknown>> {
    return rowsJoinedAtLinksOf(this, field).given;
  }

  rowsJoinedAtClosureOf<N extends LinkedField<F>>(field: N): Rows<JoinedRowData<F, unknown>> {
    return rowsJoinedAtClosureOf(this, field).given;
  }

  rowsJoinedWhere<G extends ValueMap>(
    right: Rows<G>,
    sameFieldsOf: (sides: JoinedSides<F, G>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<JoinedRowData<F, TypedObject<G>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return rowsJoinedWhere(this, right, same).given;
  }

  rowsLeftJoinedWhere<G extends ValueMap>(
    right: Rows<G>,
    sameFieldsOf: (sides: JoinedSides<F, G>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<LeftJoinedRowData<F, TypedObject<G>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return rowsLeftJoinedWhere(this, right, same).given;
  }

  /**
   * - why: blobs whatever the schema says the field links to, as a stranger writes an object that links to
   *   any blob under any field. The members are told as rows by `rowsLinkedAt`, where the expression tells them.
   * - must: take no object linked to for the store's own because the rows are, since a statement that
   *   the store recorded may link to what a stranger sent. Where it has to be a statement of the
   *   store, ask whether a Record links to it.
   */
  blobsLinkedAt<N extends LinkedField<F>>(field: N): Blobs {
    return linksAt(this, field).given;
  }

  rowsLinkedAt<N extends FieldGiving<F, LinkValue<Bytes<unknown>>>>(field: N): CollectionOf<MemberLinkedBy<F[N]>> {
    // why: the class is of the members the expression tells there, and the types tell them of the field.
    return linkedRowsAt(this, field).given as CollectionOf<MemberLinkedBy<F[N]>>;
  }
}

export function collectionAlike<C extends Blobs>(collection: C, expression: RowsExpression): ClassOf<C> {
  // why: the class of `collection` is that of `C` or narrower, which the types do not work out of `instanceof`.
  if (collection instanceof Rows) return new Rows(expression, collection.rowSchema) as ClassOf<C>;
  return (collection instanceof Objects ? new Objects(expression) : new Blobs(expression)) as ClassOf<C>;
}

/**
 * why: the schema says that a field holds a link and not what it leads to, as it is the schema of the rows of every
 * join, ordering, unnesting or link rows. The kind that gives the rows tells `G` of the rows it reads.
 */
export const rowsOfSharedSchema = <G extends ValueMap>(expression: RowsExpression, rowSchema: SchemaObject): Rows<G> =>
  new Rows(expression, rowSchema as SchemaObject<G>);

export function membersTold(collection: Blobs): string {
  if (collection instanceof Rows) return `rows of ${collection.rowSchema.title}`;
  return collection instanceof Objects ? "objects" : "blobs";
}

export const isRows = (collection: Blobs): collection is Rows<ValueMap> => collection instanceof Rows;
