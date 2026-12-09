import {
  type EncodedObject,
  encodeSchema,
  type Field,
  type Link,
  LinkValue,
  type Schema,
  type SchemaDocument,
  type ValueMap,
} from "@estoc/object";
import {
  type FieldGiving,
  type FieldTaking,
  type LinkedRow,
  linksAt,
  requireLinkAt,
  rowsOfSchema,
  rowsWhere,
  TakenFields,
  type ValueComparedWith,
} from "@estoc/query";
import type { DataOf } from "@estoc/schema";
import { type RecordData, recordSchema } from "@estoc/store";
import { isMonotone, type MembersExpression, type RowsExpression, type RowsMapped } from "./expression.ts";
import {
  heldObjectSchema,
  type Mapping,
  mappingJoinedAt,
  mappingNamed,
  mappingOf,
  mappingOfEachInClosureAt,
  mappingOfEachLinkFrom,
  mappingOfObjects,
  mappingTaking,
  type NamedFunction,
} from "./mapping.ts";
import { Stretch } from "./outcomes-backend.ts";
import type { Source } from "./source.ts";

export type FieldNames<F> = readonly (keyof F & string)[];

const rowsMapped = <F extends ValueMap>(
  rowSchema: Schema<F>,
  members: MembersExpression,
  mapping: Mapping<F>,
): RowsMapped<F> => ({ of: "rowsMapped", rowSchema, members, mapping });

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
    return new Index(rowsMapped(heldObjectSchema, this.#expression, mappingOfObjects), this.#source);
  }

  rowsOf<F extends ValueMap>(schema: Schema<F>): UniformCollection<F> {
    return new UniformCollection(rowsOfSchema(this.#expression, schema), this.#source);
  }
}

/** must: a member may be an attachment or what a stranger sent as well as an object of the store's own. */
export const heldBlobs: Collection = new Collection({ of: "blobs" });

export const linkedBlob: Collection = new Collection({ of: "linkedBlob" });

/**
 * why: the field that the links are put under is told by its name, and a name is not always one key
 * to the compiler, as a field named `10` or one of a schema made with names that are worked out. So
 * the type says of no link in the rows what it leads to.
 */
type WithLinksToAnything<F> = {
  readonly [K in keyof F]: F[K] extends LinkValue<unknown> ? LinkValue<unknown> : F[K];
};

function rowsMappedAt<N extends string>(
  rows: UniformCollection<LinkedRow<N>>,
  field: N,
  mappingAt: (schema: Schema<LinkedRow<N>>, field: N) => Mapping<ValueMap>,
): UniformCollection<ValueMap> {
  const expression = rowsExpressionOf(rows);
  const { rowSchema } = expression;
  requireLinkAt(rowSchema, field);
  return new UniformCollection<ValueMap>(
    rowsMapped(rowSchema, expression, mappingAt(rowSchema, field)),
    sourceOf(rows),
  );
}

const fieldOf = ({ fields }: SchemaDocument, name: string): Field | undefined =>
  Object.hasOwn(fields, name) ? fields[name] : undefined;

function requireValueUnder({ document }: Schema, field: string): void {
  const rowField = fieldOf(document, field);
  if (rowField === undefined) throw new Error(`a row of ${document.title} has no field ${field}`);
  if (rowField.optional === true)
    throw new Error(`a row of ${document.title} may leave out ${field}, and each row grouped has a key`);
}

function sharedSchemaOf<F extends ValueMap>(
  first: UniformCollection<F>,
  others: readonly UniformCollection<F>[],
): Schema<F> {
  const schema = first.rowSchema;
  // why: the compiler takes two schemas whose fields fit each other as one.
  if (others.some((other) => other.rowSchema.link !== schema.link))
    throw new Error("the collections in a union hold rows of one schema, and one of these holds rows of another");
  return schema;
}

/**
 * why: what rows are joined to is worked out of the blob linked to within the one step of the join,
 * where nothing keeps a row for another step to read. So it is the object linked to or what one
 * mapping gives of it, or what is taken of those, and the link of nothing but that object is taken.
 */
function mappingOfLinkedBlob(rows: RowsExpression): Mapping<ValueMap> {
  if (rows.of === "rowsTaking") {
    if (rows.rows.of !== "rowsOf" && rows.taken.some(([, taken]) => taken.take === "link"))
      throw new Error("rows joined take the link of the object linked to alone, and these take that of a row");
    return mappingTaking(mappingOfLinkedBlob(rows.rows), rows);
  }
  const isOfLinkedBlob = (rows.of === "rowsOf" || rows.of === "rowsMapped") && rows.members.of === "linkedBlob";
  if (!isOfLinkedBlob)
    throw new Error(
      "rows are joined to those that a schema or a mapping gives of linkedBlob, or to what is taken of them, and these are neither",
    );
  return rows.of === "rowsOf" ? mappingOf(rows.rowSchema) : rows.mapping;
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

  /** why: a source keeps every row as an object, one taken of others as well, so the link of any is taken. */
  link<N extends FieldTaking<G, LinkValue<EncodedObject<F>>>>(rowField: N): PartialUniformCollection<F, G> {
    return new PartialUniformCollection(this.#taken.takingLink(rowField), this.#source);
  }

  rows(): UniformCollection<G> {
    return new UniformCollection(this.#taken.rowsExpression(), this.#source);
  }
}

export class OrderedRows<F extends ValueMap> implements AsyncIterable<EncodedObject<F>> {
  readonly #rows: UniformCollection<F>;
  readonly #by: readonly string[];

  constructor(rows: UniformCollection<F>, by: readonly string[]) {
    this.#rows = rows;
    this.#by = by;
  }

  async *[Symbol.asyncIterator](): AsyncIterator<EncodedObject<F>> {
    yield* await this.#read();
  }

  async rowsFrom(start: number, count: number): Promise<EncodedObject<F>[]> {
    return this.#read(new Stretch(start, count));
  }

  #read(stretch?: Stretch): Promise<EncodedObject<F>[]> {
    const rows = rowsExpressionOf(this.#rows);
    return boundSourceOf(this.#rows).objectsInOrder(rows, this.#by, stretch);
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
    return new PartialUniformCollection(new TakenFields(this.#rows, rowSchema), sourceOf(this));
  }

  rowsOfEachLinkFrom<N extends string>(
    this: UniformCollection<LinkedRow<N>>,
    field: N,
  ): UniformCollection<WithLinksToAnything<F>> {
    return rowsMappedAt(this, field, mappingOfEachLinkFrom) as UniformCollection<WithLinksToAnything<F>>;
  }

  rowsOfEachInClosureAt<N extends string>(
    this: UniformCollection<LinkedRow<N>>,
    field: N,
  ): UniformCollection<WithLinksToAnything<F>> {
    return rowsMappedAt(this, field, mappingOfEachInClosureAt) as UniformCollection<WithLinksToAnything<F>>;
  }

  rowsJoinedAt<N extends string, G extends ValueMap>(
    this: UniformCollection<LinkedRow<N>>,
    field: N,
    linked: UniformCollection<G>,
  ): UniformCollection<F & G> {
    const rows = this.#rows;
    const { document } = rows.rowSchema;
    requireLinkAt(rows.rowSchema, field);
    const linkedFields = linked.rowSchema.document.fields;
    const sharedName = Object.keys(linkedFields).find((name) => fieldOf(document, name) !== undefined);
    if (sharedName !== undefined) throw new Error(`the rows joined both have a field ${sharedName}`);
    const schema = encodeSchema({ title: "", fields: { ...document.fields, ...linkedFields } });
    const mapping = mappingJoinedAt(rows.rowSchema, field, mappingOfLinkedBlob(linked.#rows), schema);
    // why: `linked` reads the blob each row links to and no blob of a source, so a source it is bound to is none of the join's.
    return new UniformCollection<ValueMap>(rowsMapped(schema, rows, mapping), sourceOf(this)) as UniformCollection<
      F & G
    >;
  }

  union(...others: readonly UniformCollection<F>[]): UniformCollection<F> {
    const rowSchema = sharedSchemaOf(this, others);
    const rows = [this, ...others].map(rowsExpressionOf);
    return new UniformCollection({ of: "rowsUnion", rowSchema, rows }, sharedSourceOf([this, ...others]));
  }

  orderedBy<N extends keyof F & string>(...by: readonly N[]): OrderedRows<F> {
    return new OrderedRows(this, by);
  }

  /** must: the order the rows come in is no part of what a collection gives; ask for one with `orderedBy`. */
  async *[Symbol.asyncIterator](): AsyncIterator<EncodedObject<F>> {
    yield* await boundSourceOf(this).objectsOf(this.#rows);
  }
}

export class Index<F extends ValueMap> extends UniformCollection<F> {
  readonly #rows: RowsMapped<F>;

  constructor(rows: RowsMapped<F>, source?: Source) {
    super(rows, source);
    this.#rows = rows;
  }

  /**
   * must: which blobs are read is no part of the definition, so an index over another collection has
   * the same one; it does not tell indexes apart.
   */
  get definition(): EncodedObject {
    return this.#rows.mapping.definition;
  }

  override boundTo(sourced: Collection): Index<F> {
    return new Index(this.#rows, sourceOf(sourced));
  }
}

export function indexOver<F extends ValueMap>(collection: Collection, { name, rows }: NamedFunction<F>): Index<F> {
  return new Index(rowsMapped(rows, expressionOf(collection), mappingNamed(name, rows)), sourceOf(collection));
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
