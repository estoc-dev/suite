import { type EncodedObject, LinkValue, type Schema, type ValueMap } from "@estoc/object";
import {
  type ComparedValue,
  type EntryData,
  type FieldGiving,
  type FieldGivingAt,
  type FieldOrderedWith,
  type FieldTaking,
  type HeldObjectData,
  type ItemData,
  JoinedSides,
  type JoinReach,
  type LeftJoinedEntryData,
  type LinkedByItemsAt,
  type LinkedRow,
  type Links,
  linksAt,
  type MemberOf,
  type NamedFunction,
  type OptionalField,
  type OrderedRowData,
  type OrderingField,
  type Rows,
  requireKeyAt,
  rowsAtMost,
  rowsJoinedAt,
  rowsJoinedWhere,
  rowsLacking,
  rowsLeftJoinedWhere,
  rowsLinkedAt,
  rowsOfEachGroup,
  rowsOfFunction,
  rowsOfItemsAt,
  rowsOfObjects,
  rowsOfSchema,
  rowsOrderedBy,
  rowsUnion,
  rowsWhere,
  rowsWithin,
  TakenFields,
  type ValueComparedWith,
} from "@estoc/query";
import { type RecordData, recordSchema } from "@estoc/store";
import { type IndexRows, isMonotone, type MembersExpression, type RowsExpression } from "./expression.ts";
import { mappingOfIndex } from "./mapping.ts";

export type FieldNames<F> = readonly (keyof F & string)[];

export type RowsRead<F extends ValueMap> = Rows<F> | UniformCollection<F>;

export type MembersRead<F extends ValueMap> = Links | RowsRead<F> | Collection;

// why: a source reads what a collection is made of, which nothing outside this package can, so these accessors stand outside the classes.
export let expressionOf: <F extends ValueMap>(members: MembersRead<F>) => MembersExpression;
export let rowsExpressionOf: <F extends ValueMap>(rows: RowsRead<F>) => RowsExpression<F>;

export class Collection {
  readonly #expression: MembersExpression;

  static {
    expressionOf = (members) => {
      if (#expression in members) return members.#expression;
      return "members" in members ? members.members : members.expression;
    };
  }

  constructor(expression: MembersExpression) {
    this.#expression = expression;
  }

  /**
   * must: where this is false, a member of an earlier snapshot may be none of a later one, so read
   * the collection again rather than adding the members of each blob as it is written.
   */
  get isMonotone(): boolean {
    return isMonotone(this.#expression);
  }

  rowsOfObjects(): Index<HeldObjectData> {
    return new Index(rowsOfObjects(this.#expression));
  }

  rowsOfFunction<F extends ValueMap>(named: NamedFunction<F>): Index<F> {
    return new Index(rowsOfFunction(this.#expression, named));
  }

  rowsOf<F extends ValueMap>(schema: Schema<F>): UniformCollection<F> {
    return new UniformCollection(rowsOfSchema(this.#expression, schema));
  }
}

/** must: a member may be an attachment or what a stranger sent as well as an object of the store's own. */
export const heldBlobs: Collection = new Collection({ of: "blobs" });

function entriesOf<F extends ValueMap, C extends Collection>(
  left: UniformCollection<F>,
  field: string,
  reach: JoinReach,
  right: C,
): UniformCollection<EntryData<F, MemberOf<C>>> {
  const rows = rowsJoinedAt(rowsExpressionOf(left), field, reach, expressionOf(right));
  // why: the compiler works out what a member is of every collection together, and so of none.
  return new UniformCollection(rows) as UniformCollection<EntryData<F>> as UniformCollection<EntryData<F, MemberOf<C>>>;
}

export class PartialUniformCollection<F extends ValueMap, G extends ValueMap> {
  readonly #taken: TakenFields<RowsExpression<F>, G>;

  constructor(taken: TakenFields<RowsExpression<F>, G>) {
    this.#taken = taken;
  }

  field<N extends keyof G & string, M extends FieldGiving<F, G[N]>>(
    rowField: N,
    field: M,
  ): PartialUniformCollection<F, G> {
    return new PartialUniformCollection(this.#taken.takingField(rowField, field));
  }

  fieldAt<N extends keyof G & string, K extends keyof F & string, M extends FieldGivingAt<F, K, G[N]>>(
    rowField: N,
    link: K,
    field: M,
  ): PartialUniformCollection<F, G> {
    return new PartialUniformCollection(this.#taken.takingFieldAt(rowField, link, field));
  }

  link<N extends FieldTaking<G, LinkValue<EncodedObject<F>>>>(rowField: N): PartialUniformCollection<F, G> {
    return new PartialUniformCollection(this.#taken.takingLink(rowField));
  }

  rows(): UniformCollection<G> {
    return new UniformCollection(this.#taken.rowsExpression());
  }
}

/**
 * - why: a mapping that throws on a blob does not make the reading throw, since anyone can send a
 *   blob that one fails on, and that would stop the other rows from being read.
 * - must: what needs every row reads the `results` for failures, and those of each collection that
 *   this one reads where it holds that one, since a module may keep to itself a collection that the
 *   one it gives reads.
 */
export class UniformCollection<F extends ValueMap> extends Collection {
  readonly #rows: RowsExpression<F>;

  static {
    rowsExpressionOf = (rows) => (#rows in rows ? rows.#rows : rows.expression);
  }

  constructor(rows: RowsExpression<F>) {
    super(rows);
    this.#rows = rows;
  }

  get rowSchema(): Schema<F> {
    return this.#rows.rowSchema;
  }

  get results(): Collection {
    return new Collection({ of: "results", rows: this.#rows });
  }

  /**
   * must: take no blob linked to for the store's own because the rows are, since a statement that
   * the store recorded may link to what a stranger sent. Where it has to be a statement of the
   * store, ask whether a Record links to it.
   */
  linksAt<N extends string>(this: UniformCollection<LinkedRow<N>>, field: N): Collection {
    return new Collection(linksAt(this.#rows, field));
  }

  /**
   * why: a group holds every row of its value among the blobs of the source, so it is worked out
   * each time the collection is read and is kept as the outcome of no step.
   */
  groupedBy<N extends FieldGiving<F, ComparedValue>>(field: N): GroupedCollection<F> {
    requireKeyAt(this.#rows.rowSchema, field);
    return new GroupedCollection(this.#rows, field);
  }

  /**
   * why: the value is no part of a mapping; the rows that hold it are found among those kept when
   * they are read, so asking for another value takes no step.
   */
  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): UniformCollection<F> {
    return new UniformCollection(rowsWhere(this.#rows, field, value));
  }

  rowsTaking<G extends ValueMap>(rowSchema: Schema<G>): PartialUniformCollection<F, G> {
    const rows = this.#rows;
    const taken = new TakenFields(rows, rowSchema, (field) => rowsLinkedAt(rows, field));
    return new PartialUniformCollection(taken);
  }

  rowsJoinedAt<N extends string, C extends Collection>(
    this: UniformCollection<F & LinkedRow<N>>,
    field: N,
    right: C,
  ): UniformCollection<EntryData<F, MemberOf<C>>> {
    return entriesOf(this, field, "itself", right);
  }

  rowsJoinedAtLinksOf<N extends string, C extends Collection>(
    this: UniformCollection<F & LinkedRow<N>>,
    field: N,
    right: C,
  ): UniformCollection<EntryData<F, MemberOf<C>>> {
    return entriesOf(this, field, "links", right);
  }

  rowsJoinedAtClosureOf<N extends string, C extends Collection>(
    this: UniformCollection<F & LinkedRow<N>>,
    field: N,
    right: C,
  ): UniformCollection<EntryData<F, MemberOf<C>>> {
    return entriesOf(this, field, "closure", right);
  }

  rowsJoinedWhere<G extends ValueMap>(
    right: UniformCollection<G>,
  ): JoinedSides<F, G, UniformCollection<EntryData<F, EncodedObject<G>>>> {
    return new JoinedSides((same) => new UniformCollection(rowsJoinedWhere(this.#rows, right.#rows, same)));
  }

  rowsLeftJoinedWhere<G extends ValueMap>(
    right: UniformCollection<G>,
  ): JoinedSides<F, G, UniformCollection<LeftJoinedEntryData<F, EncodedObject<G>>>> {
    return new JoinedSides((same) => new UniformCollection(rowsLeftJoinedWhere(this.#rows, right.#rows, same)));
  }

  itemsAt<N extends FieldGiving<F, readonly LinkValue<unknown>[]>>(
    field: N,
  ): UniformCollection<ItemData<F, LinkedByItemsAt<F, N>>> {
    return new UniformCollection(rowsOfItemsAt(this.#rows, field));
  }

  union(...others: readonly UniformCollection<F>[]): UniformCollection<F> {
    return new UniformCollection(rowsUnion([this.#rows, ...others.map(rowsExpressionOf)]));
  }

  /** why: `start` is within the range and `end` is not, so the ranges of one length that follow each other hold each row once. */
  rowsWithin<N extends FieldGiving<F, number>>(field: N, start: number, end: number): UniformCollection<F> {
    return new UniformCollection(rowsWithin(this.#rows, field, start, end));
  }

  rowsAtMost<N extends keyof F & string, M extends FieldOrderedWith<F, F[N]>>(
    field: N,
    boundField: M,
  ): UniformCollection<F> {
    return new UniformCollection(rowsAtMost(this.#rows, field, boundField));
  }

  rowsLacking<N extends OptionalField<F>>(field: N): UniformCollection<F> {
    return new UniformCollection(rowsLacking(this.#rows, field));
  }

  orderedBy<N extends keyof F & string>(...by: readonly OrderingField<N>[]): UniformCollection<OrderedRowData<F>> {
    return new UniformCollection(rowsOrderedBy(this.#rows, by));
  }
}

export class GroupedCollection<F extends ValueMap> extends Collection {
  readonly #rows: RowsExpression<F>;
  readonly #field: string;

  constructor(rows: RowsExpression<F>, field: string) {
    super({ of: "groups", rows, field });
    this.#rows = rows;
    this.#field = field;
  }

  /**
   * must: `rowsGivenOf` declares what is given of any one group, of the rows it is handed, since it is
   * called once as the collection is declared and for no group in turn.
   */
  rowsOfEachGroup<G extends ValueMap>(
    rowsGivenOf: (group: UniformCollection<F>) => UniformCollection<G>,
  ): UniformCollection<G> {
    return new UniformCollection(
      rowsOfEachGroup<RowsExpression, F, G>(this.#rows, this.#field, (group) =>
        rowsExpressionOf(rowsGivenOf(new UniformCollection(group))),
      ),
    );
  }
}

export class Index<F extends ValueMap> extends UniformCollection<F> {
  readonly #rows: IndexRows<F>;

  constructor(rows: IndexRows<F>) {
    super(rows);
    this.#rows = rows;
  }

  /**
   * must: which blobs are read is no part of the definition, so an index over another collection has
   * the same one; it does not tell indexes apart.
   */
  get definition(): EncodedObject {
    return mappingOfIndex(this.#rows).definition;
  }
}

export const heldObjects = heldBlobs.rowsOfObjects();

/**
 * must: a member names `schema` and may not fit it, and may come from anywhere, since anyone can
 * send a bundle with an object of any schema in it.
 */
export function heldObjectsOf(schema: Schema): Collection {
  return heldObjects.rowsWhere("schema", new LinkValue(schema.link)).linksAt("object");
}

export const heldRecords: UniformCollection<RecordData> = heldObjectsOf(recordSchema).rowsOf(recordSchema);

export const recordedStatements: Collection = heldRecords.linksAt("object");

export const uniformCollectionOf = <F extends ValueMap>(rows: Rows<F>): UniformCollection<F> =>
  new UniformCollection(rows.expression);
