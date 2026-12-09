import { type EncodedObject, type Link, LinkValue, type Schema, type ValueMap } from "@estoc/object";
import {
  type EntryData,
  type FieldGiving,
  type FieldGivingAt,
  type FieldTaking,
  type JoinReach,
  type LinkedRow,
  linksAt,
  type MemberOf,
  type NamedFunction,
  type OrderedRowData,
  rowsJoinedAt,
  rowsLinkedAt,
  rowsOfFunction,
  rowsOfSchema,
  rowsOrderedBy,
  rowsUnion,
  rowsWhere,
  rowsWithin,
  TakenFields,
  type ValueComparedWith,
} from "@estoc/query";
import type { DataOf } from "@estoc/schema";
import { type RecordData, recordSchema } from "@estoc/store";
import { type IndexRows, isMonotone, type MembersExpression, type RowsExpression } from "./expression.ts";
import { heldObjectSchema, mappingOfIndex } from "./mapping.ts";
import { Stretch } from "./outcomes-backend.ts";
import type { Source } from "./source.ts";

export type FieldNames<F> = readonly (keyof F & string)[];

// why: a queryable reads what a collection is made of, which nothing outside this package can, so these accessors stand outside the classes.
export let expressionOf: (collection: Collection) => MembersExpression;
let rowsExpressionOf: <F extends ValueMap>(rows: UniformCollection<F>) => RowsExpression<F>;
let sourceOf: (collection: Collection) => Source | undefined;

function boundSourceOf(collection: Collection): Source {
  const source = sourceOf(collection);
  if (source === undefined) throw new Error("a collection is read of the source it is bound to, and this one has none");
  return source;
}

function sharedSourceOf(collections: readonly Collection[]): Source | undefined {
  const [source, ...others] = new Set(collections.map(sourceOf).filter((source) => source !== undefined));
  if (others.length > 0)
    throw new Error("collections put together are read of one source, and these are bound to more than one");
  return source;
}

export class Collection {
  readonly #expression: MembersExpression;
  readonly #source: Source | undefined;

  static {
    expressionOf = (collection) => collection.#expression;
    sourceOf = (collection) => collection.#source;
  }

  constructor(expression: MembersExpression, source?: Source) {
    this.#expression = expression;
    this.#source = source;
  }

  boundTo(sourced: Collection): Collection {
    return new Collection(this.#expression, sourced.#source);
  }

  get blobCount(): number {
    return boundSourceOf(this).blobCount;
  }

  /**
   * must: where this is false, a member of an earlier snapshot may be none of a later one, so read
   * the collection again rather than adding the members of each blob as it is written.
   */
  get isMonotone(): boolean {
    return isMonotone(this.#expression);
  }

  async memberCount(): Promise<number> {
    return boundSourceOf(this).memberCountOf(this.#expression);
  }

  async members(): Promise<Link<unknown>[]> {
    return boundSourceOf(this).membersOf(this.#expression);
  }

  async membersFrom(start: number, count: number): Promise<Link<unknown>[]> {
    return boundSourceOf(this).membersOf(this.#expression, new Stretch(start, count));
  }

  rowsOfObjects(): Index<DataOf<typeof heldObjectSchema>> {
    return new Index({ of: "rowsOfObjects", members: this.#expression, rowSchema: heldObjectSchema }, this.#source);
  }

  rowsOfFunction<F extends ValueMap>(named: NamedFunction<F>): Index<F> {
    return new Index(rowsOfFunction(this.#expression, named), this.#source);
  }

  rowsOf<F extends ValueMap>(schema: Schema<F>): UniformCollection<F> {
    return new UniformCollection(rowsOfSchema(this.#expression, schema), this.#source);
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
  return new UniformCollection(rows, sharedSourceOf([left, right])) as UniformCollection<
    EntryData<F>
  > as UniformCollection<EntryData<F, MemberOf<C>>>;
}

function requireValueUnder({ document }: Schema, field: string): void {
  const rowField = Object.hasOwn(document.fields, field) ? document.fields[field] : undefined;
  if (rowField === undefined) throw new Error(`a row of ${document.title} has no field ${field}`);
  if (rowField.optional === true)
    throw new Error(`a row of ${document.title} may leave out ${field}, and each row grouped has a key`);
}

export class PartialUniformCollection<F extends ValueMap, G extends ValueMap> {
  readonly #taken: TakenFields<RowsExpression<F>, G>;
  readonly #source: Source | undefined;

  constructor(taken: TakenFields<RowsExpression<F>, G>, source: Source | undefined) {
    this.#taken = taken;
    this.#source = source;
  }

  field<N extends keyof G & string, M extends FieldGiving<F, G[N]>>(
    rowField: N,
    field: M,
  ): PartialUniformCollection<F, G> {
    return new PartialUniformCollection(this.#taken.takingField(rowField, field), this.#source);
  }

  fieldAt<N extends keyof G & string, K extends keyof F & string, M extends FieldGivingAt<F, K, G[N]>>(
    rowField: N,
    link: K,
    field: M,
  ): PartialUniformCollection<F, G> {
    return new PartialUniformCollection(this.#taken.takingFieldAt(rowField, link, field), this.#source);
  }

  link<N extends FieldTaking<G, LinkValue<EncodedObject<F>>>>(rowField: N): PartialUniformCollection<F, G> {
    return new PartialUniformCollection(this.#taken.takingLink(rowField), this.#source);
  }

  rows(): UniformCollection<G> {
    return new UniformCollection(this.#taken.rowsExpression(), this.#source);
  }
}

/**
 * - why: a mapping that throws on a blob does not make the reading throw, since anyone can send a
 *   blob that one fails on, and that would stop the other rows from being read.
 * - must: what needs every row reads the `results` for failures, and those of each collection that
 *   this one reads where it holds that one, since a module may keep to itself a collection that the
 *   one it gives reads.
 */
export class UniformCollection<F extends ValueMap> extends Collection implements AsyncIterable<EncodedObject<F>> {
  readonly #rows: RowsExpression<F>;

  static {
    rowsExpressionOf = (rows) => rows.#rows;
  }

  constructor(rows: RowsExpression<F>, source?: Source) {
    super(rows, source);
    this.#rows = rows;
  }

  override boundTo(sourced: Collection): UniformCollection<F> {
    return new UniformCollection(this.#rows, sourceOf(sourced));
  }

  get rowSchema(): Schema<F> {
    return this.#rows.rowSchema;
  }

  get results(): Collection {
    return new Collection({ of: "results", rows: this.#rows }, sourceOf(this));
  }

  /**
   * must: take no blob linked to for the store's own because the rows are, since a statement that
   * the store recorded may link to what a stranger sent. Where it has to be a statement of the
   * store, ask whether a Record links to it.
   */
  linksAt<N extends string>(this: UniformCollection<LinkedRow<N>>, field: N): Collection {
    return new Collection(linksAt(this.#rows, field), sourceOf(this));
  }

  /**
   * why: a group holds every row of its value among the blobs of the source, so it is worked out
   * each time the collection is read and is kept as the outcome of no step.
   */
  groupedBy<N extends keyof F & string>(field: N): Collection {
    requireValueUnder(this.#rows.rowSchema, field);
    return new Collection({ of: "groups", rows: this.#rows, field }, sourceOf(this));
  }

  /**
   * why: the value is no part of a mapping; the rows that hold it are found among those kept when
   * they are read, so asking for another value takes no step.
   */
  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): UniformCollection<F> {
    return new UniformCollection(rowsWhere(this.#rows, field, value), sourceOf(this));
  }

  rowsTaking<G extends ValueMap>(rowSchema: Schema<G>): PartialUniformCollection<F, G> {
    const rows = this.#rows;
    const taken = new TakenFields(rows, rowSchema, (field) => rowsLinkedAt(rows, field));
    return new PartialUniformCollection(taken, sourceOf(this));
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

  union(...others: readonly UniformCollection<F>[]): UniformCollection<F> {
    const rows = rowsUnion([this.#rows, ...others.map(rowsExpressionOf)]);
    return new UniformCollection(rows, sharedSourceOf([this, ...others]));
  }

  /** why: `start` is within the range and `end` is not, so the ranges of one length that follow each other hold each row once. */
  rowsWithin<N extends FieldGiving<F, number>>(field: N, start: number, end: number): UniformCollection<F> {
    return new UniformCollection(rowsWithin(this.#rows, field, start, end), sourceOf(this));
  }

  /**
   * why: rows that hold the same under each field of `by` go by their other fields, in the order the
   * names are written to the schema, and then by their links, so no two rows are at one index.
   */
  orderedBy<N extends keyof F & string>(...by: readonly N[]): UniformCollection<OrderedRowData<F>> {
    return new UniformCollection(rowsOrderedBy(this.#rows, by), sourceOf(this));
  }

  /**
   * must: the order the rows come in is no part of what a collection gives; ask for one with
   * `orderedBy`, which gives each row its index.
   */
  async *[Symbol.asyncIterator](): AsyncIterator<EncodedObject<F>> {
    yield* await boundSourceOf(this).objectsOf(this.#rows);
  }
}

/**
 * why: an ordered row holds the link of its row and none of the fields, so the rows are read as the
 * objects those links lead to, in the order of the indexes.
 */
export async function rowsInOrderOf<F extends ValueMap>(
  orderedRows: UniformCollection<OrderedRowData<F>>,
): Promise<EncodedObject<F>[]> {
  const expression = rowsExpressionOf(orderedRows);
  const rowsLinked = rowsLinkedAt(expression, "row");
  if (rowsLinked === undefined) throw new Error("nothing tells which rows these ordered rows are of");
  // why: the compiler is told what an ordered row links to, and the expression is asked which schema that is.
  const rowSchema = rowsLinked.rowSchema as Schema<ValueMap> as Schema<F>;
  return boundSourceOf(orderedRows).objectsInOrderOf(expression, rowSchema);
}

export class Index<F extends ValueMap> extends UniformCollection<F> {
  readonly #rows: IndexRows<F>;

  constructor(rows: IndexRows<F>, source?: Source) {
    super(rows, source);
    this.#rows = rows;
  }

  /**
   * must: which blobs are read is no part of the definition, so an index over another collection has
   * the same one; it does not tell indexes apart.
   */
  get definition(): EncodedObject {
    return mappingOfIndex(this.#rows).definition;
  }

  override boundTo(sourced: Collection): Index<F> {
    return new Index(this.#rows, sourceOf(sourced));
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
