import type { Blob, DataObject, DataOf, FieldValuesOf, Reference, SchemaObject } from "@estoc/object";
import type { Blobs, classType, MemberOf, memberType } from "./blobs.ts";
import {
  type CollectionOf,
  type FieldGiving,
  type FieldOrderedWith,
  JoinedSides,
  type LinkedField,
  type MemberLinkedBy,
  type OptionalField,
  type SameFieldsTold,
  type TakenFieldFitting,
  TakenFields,
  type ValueComparedWith,
} from "./collection.ts";
import type { CollectionQuery } from "./collection-query.ts";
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
import { Objects } from "./objects.ts";
import { type OrderedRowSchema, type OrderingField, rowsOrderedBy } from "./ordering.ts";
import { linkedCollectionAt, membersLinkedAt, rowsTaking } from "./taken-fields.ts";
import { type LinkedByItemsAt, rowsUnnestedAt, type UnnestedRowSchema } from "./unnesting.ts";
import type { ComparedValue } from "./value-objects.ts";

export class Rows<out S extends SchemaObject> extends Objects {
  declare readonly [memberType]: DataObject<S>;
  declare readonly [classType]: Rows<S>;
  readonly rowSchema: S;

  constructor(query: CollectionQuery, rowSchema: S) {
    super(query);
    this.rowSchema = rowSchema;
  }

  rowsTaking<T extends SchemaObject>(
    rowSchema: T,
    takenFieldsOf: (fields: TakenFields<S, T>) => readonly [TakenFieldFitting<S, T>, ...TakenFieldFitting<S, T>[]],
  ): Rows<T> {
    return rowsTaking(this, rowSchema, takenFieldsOf(new TakenFields()));
  }

  rowsWhere<N extends keyof FieldValuesOf<S> & string>(
    field: N,
    value: ValueComparedWith<FieldValuesOf<S>[N]>,
  ): Rows<S> {
    return rowsWhere(this, field, value);
  }

  /** why: `start` is within the range and `end` is not, so the ranges of one length that follow each other hold each row once. */
  rowsWithin<N extends FieldGiving<FieldValuesOf<S>, number>>(field: N, start: number, end: number): Rows<S> {
    return rowsWithin(this, field, start, end);
  }

  rowsAtMost<
    N extends keyof FieldValuesOf<S> & string,
    K extends FieldOrderedWith<FieldValuesOf<S>, FieldValuesOf<S>[N]>,
  >(field: N, boundField: K): Rows<S> {
    return rowsAtMost(this, field, boundField);
  }

  rowsLacking<N extends OptionalField<FieldValuesOf<S>>>(field: N): Rows<S> {
    return rowsLacking(this, field);
  }

  orderedBy<N extends keyof DataOf<S> & string>(...by: readonly OrderingField<N>[]): Rows<OrderedRowSchema<S>> {
    return rowsOrderedBy(this, by);
  }

  rowsUnnestedAt<N extends FieldGiving<FieldValuesOf<S>, readonly Reference<unknown>[]>>(
    field: N,
  ): Rows<UnnestedRowSchema<S, LinkedByItemsAt<FieldValuesOf<S>, N>>> {
    return rowsUnnestedAt(this, field);
  }

  groupedBy<N extends FieldGiving<FieldValuesOf<S>, Reference<unknown> | ComparedValue>>(field: N): Grouping<S> {
    return rowsGroupedBy(this, field);
  }

  rowsJoinedAt<N extends LinkedField<FieldValuesOf<S>>, R extends Blobs>(
    field: N,
    right: R,
  ): Rows<JoinedRowSchema<S, MemberOf<R>>> {
    return rowsJoinedAt(this, field, right);
  }

  rowsJoinedAtLinksOf<N extends LinkedField<FieldValuesOf<S>>>(field: N): Rows<JoinedRowSchema<S, unknown>> {
    return rowsJoinedAtLinksOf(this, field);
  }

  rowsJoinedAtClosureOf<N extends LinkedField<FieldValuesOf<S>>>(field: N): Rows<JoinedRowSchema<S, unknown>> {
    return rowsJoinedAtClosureOf(this, field);
  }

  rowsJoinedWhere<T extends SchemaObject>(
    right: Rows<T>,
    sameFieldsOf: (sides: JoinedSides<S, T>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<JoinedRowSchema<S, DataObject<T>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return rowsJoinedWhere(this, right, same);
  }

  rowsLeftJoinedWhere<T extends SchemaObject>(
    right: Rows<T>,
    sameFieldsOf: (sides: JoinedSides<S, T>) => readonly [SameFieldsTold, ...SameFieldsTold[]],
  ): Rows<LeftJoinedRowSchema<S, DataObject<T>>> {
    const same = sameFieldsOf(new JoinedSides()).map(({ sameFields }) => sameFields);
    return rowsLeftJoinedWhere(this, right, same);
  }

  /**
   * - why: typed as blobs whatever the schema says the field links to, as a stranger writes an object that
   *   links to any blob under any field. Where the query tells which rows are there, the collection is
   *   of their class, and `collectionLinkedAt` types it so.
   * - must: take no object linked to for the store's own because the rows are, since a statement that
   *   the store recorded may link to what a stranger sent. Where it has to be a statement of the
   *   store, ask whether a Record among the roots links to it.
   */
  blobsLinkedAt<N extends LinkedField<FieldValuesOf<S>>>(field: N): Blobs {
    return membersLinkedAt(this, field);
  }

  collectionLinkedAt<N extends FieldGiving<FieldValuesOf<S>, Reference<Blob>>>(
    field: N,
  ): CollectionOf<MemberLinkedBy<FieldValuesOf<S>[N]>> {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the class is that of the rows the query tells there, and the types tell them of the field.
    return linkedCollectionAt(this, field) as CollectionOf<MemberLinkedBy<FieldValuesOf<S>[N]>>;
  }
}
