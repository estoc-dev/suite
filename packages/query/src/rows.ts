import type { Bytes, LinkValue, SchemaObject, TypedObject, ValueMap } from "@estoc/object";
import type { Blobs, classType, MemberOf, memberType } from "./blobs.ts";
import {
  type CollectionOf,
  type FieldGiving,
  type FieldOrderedWith,
  GroupedRows,
  JoinedSides,
  type LinkedField,
  type MemberLinkedBy,
  type OptionalField,
  type SameFieldsTold,
  type TakenFieldFitting,
  TakenFields,
  type ValueComparedWith,
} from "./collection.ts";
import type { RowsExpression } from "./expression.ts";
import {
  type JoinedRowData,
  type LeftJoinedRowData,
  rowsJoinedAt,
  rowsJoinedAtClosureOf,
  rowsJoinedAtLinksOf,
  rowsJoinedWhere,
  rowsLeftJoinedWhere,
} from "./joins.ts";
import { rowsAtMost, rowsLacking, rowsWhere, rowsWithin } from "./kept-rows.ts";
import { rowSchemaOf } from "./members.ts";
import { Objects } from "./objects.ts";
import { type OrderedRowData, type OrderingField, rowsOrderedBy } from "./ordering.ts";
import { linkedRowsAt, membersLinkedAt, rowsTaking } from "./taken-fields.ts";
import { type LinkedByItemsAt, rowsUnnestedAt, type UnnestedRowData } from "./unnesting.ts";
import type { ComparedValue } from "./value-objects.ts";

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
    return rowsTaking(this, rowSchema, takenFieldsOf(new TakenFields()));
  }

  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): Rows<F> {
    return rowsWhere(this, field, value);
  }

  /** why: `start` is within the range and `end` is not, so the ranges of one length that follow each other hold each row once. */
  rowsWithin<N extends FieldGiving<F, number>>(field: N, start: number, end: number): Rows<F> {
    return rowsWithin(this, field, start, end);
  }

  rowsAtMost<N extends keyof F & string, K extends FieldOrderedWith<F, F[N]>>(field: N, boundField: K): Rows<F> {
    return rowsAtMost(this, field, boundField);
  }

  rowsLacking<N extends OptionalField<F>>(field: N): Rows<F> {
    return rowsLacking(this, field);
  }

  orderedBy<N extends keyof F & string>(...by: readonly OrderingField<N>[]): Rows<OrderedRowData<F>> {
    return rowsOrderedBy(this, by);
  }

  rowsUnnestedAt<N extends FieldGiving<F, readonly LinkValue<unknown>[]>>(
    field: N,
  ): Rows<UnnestedRowData<F, LinkedByItemsAt<F, N>>> {
    return rowsUnnestedAt(this, field);
  }

  groupedBy<N extends FieldGiving<F, ComparedValue>>(field: N): GroupedRows<F> {
    return new GroupedRows(this, field);
  }

  rowsJoinedAt<N extends LinkedField<F>, R extends Blobs>(field: N, right: R): Rows<JoinedRowData<F, MemberOf<R>>> {
    return rowsJoinedAt(this, field, right);
  }

  rowsJoinedAtLinksOf<N extends LinkedField<F>>(field: N): Rows<JoinedRowData<F, unknown>> {
    return rowsJoinedAtLinksOf(this, field);
  }

  rowsJoinedAtClosureOf<N extends LinkedField<F>>(field: N): Rows<JoinedRowData<F, unknown>> {
    return rowsJoinedAtClosureOf(this, field);
  }

  rowsJoinedWhere<G extends ValueMap>(
    right: Rows<G>,
    sameFieldsOf: (sides: JoinedSides<F, G>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<JoinedRowData<F, TypedObject<G>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return rowsJoinedWhere(this, right, same);
  }

  rowsLeftJoinedWhere<G extends ValueMap>(
    right: Rows<G>,
    sameFieldsOf: (sides: JoinedSides<F, G>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<LeftJoinedRowData<F, TypedObject<G>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return rowsLeftJoinedWhere(this, right, same);
  }

  /**
   * - why: blobs whatever the schema says the field links to, as a stranger writes an object that links to
   *   any blob under any field. The members are told as rows by `rowsLinkedAt`, where the expression tells them.
   * - must: take no object linked to for the store's own because the rows are, since a statement that
   *   the store recorded may link to what a stranger sent. Where it has to be a statement of the
   *   store, ask whether a Record links to it.
   */
  blobsLinkedAt<N extends LinkedField<F>>(field: N): Blobs {
    return membersLinkedAt(this, field);
  }

  rowsLinkedAt<N extends FieldGiving<F, LinkValue<Bytes<unknown>>>>(field: N): CollectionOf<MemberLinkedBy<F[N]>> {
    // why: the class is of the members the expression tells there, and the types tell them of the field.
    return linkedRowsAt(this, field) as CollectionOf<MemberLinkedBy<F[N]>>;
  }
}
