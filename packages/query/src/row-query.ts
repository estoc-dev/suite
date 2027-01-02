import type { Blob, DataObject, DataOf, FieldValuesOf, LinkValue, SchemaObject } from "@estoc/object";
import { type Grouping, rowsGroupedBy } from "./groups.ts";
import {
  type JoinedRowSchema,
  type LeftJoinedRowSchema,
  rowsJoinedAt,
  rowsJoinedAtClosureOf,
  rowsJoinedAtLinksOf,
  rowsJoinedWhere,
  rowsLeftJoinedWhere,
} from "./joins.ts";
import { rowsAtMost, rowsLacking, rowsWhere, rowsWithin } from "./kept-rows.ts";
import { type MemberType, rowType } from "./member-type.ts";
import { ObjectQuery } from "./object-query.ts";
import { type OrderedRowSchema, type OrderingField, rowsOrderedBy } from "./ordering.ts";
import {
  type FieldGiving,
  type FieldOrderedWith,
  JoinedSides,
  type LinkedField,
  type OptionalField,
  type QueryOf,
  type SameFieldsTold,
  type TakenFieldFitting,
  TakenFields,
  type ValueComparedWith,
} from "./queries.ts";
import type { classType, MemberOf, memberType, Query } from "./query.ts";
import type { QueryNode } from "./query-node.ts";
import { linkedCollectionAt, membersLinkedAt, rowsTaking } from "./taken-fields.ts";
import { type LinkedByItemsAt, rowsUnnestedAt, type UnnestedRowSchema } from "./unnesting.ts";
import type { ComparedValue } from "./value-objects.ts";

export class RowQuery<out S extends SchemaObject> extends ObjectQuery {
  declare readonly [memberType]: DataObject<S>;
  declare readonly [classType]: RowQuery<S>;
  readonly rowSchema: S;

  constructor(node: QueryNode, rowSchema: S) {
    super(node);
    this.rowSchema = rowSchema;
  }

  rowsTaking<T extends SchemaObject>(
    rowSchema: T,
    takenFieldsOf: (fields: TakenFields<S, T>) => readonly [TakenFieldFitting<S, T>, ...TakenFieldFitting<S, T>[]],
  ): RowQuery<T> {
    return rowsTaking(this, rowSchema, takenFieldsOf(new TakenFields()));
  }

  rowsWhere<N extends keyof FieldValuesOf<S> & string>(
    field: N,
    value: ValueComparedWith<FieldValuesOf<S>[N]>,
  ): RowQuery<S> {
    return rowsWhere(this, field, value);
  }

  /** why: `start` is within the range and `end` is not, so the ranges of one length that follow each other hold each row once. */
  rowsWithin<N extends FieldGiving<FieldValuesOf<S>, number>>(field: N, start: number, end: number): RowQuery<S> {
    return rowsWithin(this, field, start, end);
  }

  rowsAtMost<
    N extends keyof FieldValuesOf<S> & string,
    K extends FieldOrderedWith<FieldValuesOf<S>, FieldValuesOf<S>[N]>,
  >(field: N, boundField: K): RowQuery<S> {
    return rowsAtMost(this, field, boundField);
  }

  rowsLacking<N extends OptionalField<FieldValuesOf<S>>>(field: N): RowQuery<S> {
    return rowsLacking(this, field);
  }

  orderedBy<N extends keyof DataOf<S> & string>(...by: readonly OrderingField<N>[]): RowQuery<OrderedRowSchema<S>> {
    return rowsOrderedBy(this, by);
  }

  rowsUnnestedAt<N extends FieldGiving<FieldValuesOf<S>, readonly LinkValue<unknown>[]>>(
    field: N,
  ): RowQuery<UnnestedRowSchema<S, LinkedByItemsAt<FieldValuesOf<S>, N>>> {
    return rowsUnnestedAt(this, field);
  }

  groupedBy<N extends FieldGiving<FieldValuesOf<S>, LinkValue<unknown> | ComparedValue>>(field: N): Grouping<S> {
    return rowsGroupedBy(this, field);
  }

  rowsJoinedAt<N extends LinkedField<FieldValuesOf<S>>, R extends Query>(
    field: N,
    right: R,
  ): RowQuery<JoinedRowSchema<S, MemberOf<R>>> {
    return rowsJoinedAt(this, field, right);
  }

  rowsJoinedAtLinksOf<N extends LinkedField<FieldValuesOf<S>>>(field: N): RowQuery<JoinedRowSchema<S, unknown>> {
    return rowsJoinedAtLinksOf(this, field);
  }

  rowsJoinedAtClosureOf<N extends LinkedField<FieldValuesOf<S>>>(field: N): RowQuery<JoinedRowSchema<S, unknown>> {
    return rowsJoinedAtClosureOf(this, field);
  }

  rowsJoinedWhere<T extends SchemaObject>(
    right: RowQuery<T>,
    sameFieldsOf: (sides: JoinedSides<S, T>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): RowQuery<JoinedRowSchema<S, DataObject<T>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return rowsJoinedWhere(this, right, same);
  }

  rowsLeftJoinedWhere<T extends SchemaObject>(
    right: RowQuery<T>,
    sameFieldsOf: (sides: JoinedSides<S, T>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): RowQuery<LeftJoinedRowSchema<S, DataObject<T>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return rowsLeftJoinedWhere(this, right, same);
  }

  /**
   * why: joined to the rows again at the end and not read of their links, as tables hold the fields of rows one link
   * away from others and not of those two links away.
   */
  subtracting(others: Query): RowQuery<S> {
    const rowLinks = this.linkRows();
    return rowLinks
      .rowsLeftJoinedWhere(others.linkRows(), (sides) => [sides.same("link", "link")])
      .rowsLacking("right")
      .collectionLinkedAt("left", rowLinks.memberType)
      .rowsJoinedAt("link", this)
      .collectionLinkedAt("right", rowType(this.rowSchema));
  }

  /**
   * why: typed as blobs whatever the schema says the field links to, as a stranger writes an object that
   * links to any blob under any field. Where the rows tell a type under the field, the query is of its
   * class, and `collectionLinkedAt` types it as the type given there.
   */
  blobsLinkedAt<N extends LinkedField<FieldValuesOf<S>>>(field: N): Query {
    return membersLinkedAt(this, field);
  }

  /**
   * why: typed by a type that is given and held to what the rows tell under the field, and not by what the
   * schema says the field links to, as the compiler takes two schemas of like fields for one.
   */
  collectionLinkedAt<N extends LinkedField<FieldValuesOf<S>>, M extends Blob>(
    field: N,
    type: MemberType<M>,
  ): QueryOf<M> {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the type that the rows tell under the field fits the type given, so the query is of the class of the type given or a narrower one.
    return linkedCollectionAt(this, field, type) as QueryOf<M>;
  }
}
