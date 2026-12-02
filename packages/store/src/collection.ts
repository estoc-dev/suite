import { type EncodedObject, encodeSchema, type Link, LinkValue, type Schema, type ValueMap } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import {
  anyMemberObject,
  type ComparedValue,
  fieldOf,
  requireFieldComparedWith,
  type ValueComparedWith,
  type ValuePath,
} from "./definition.ts";
import { fieldValueOf } from "./field-value.ts";
import {
  type LinkedRow,
  type Mapping,
  mappingJoinedAt,
  mappingNamed,
  mappingOf,
  mappingOfEachInClosureAt,
  mappingOfEachLinkFrom,
  mappingTaking,
  type NamedFunction,
} from "./mapping.ts";
import { type RecordData, recordSchema } from "./record.ts";
import type { Source } from "./source.ts";
import type { FieldValue, MemberQuery, RowsQuery, Stretch } from "./sqlite-backend.ts";

export type FieldNames<F> = readonly (keyof F & string)[];

/**
 * What gives the members of a collection among the blobs of whatever source it is read of. A
 * collection is one of these with the source it is bound to, where it has one.
 */
export abstract class Expression {
  /**
   * True where every member it gives among some blobs is one it gives among any blobs that hold
   * those as well. It is worked out of what the expression is made of, with no look at the members:
   * one that reads groups anywhere within is false, and may give only more members all the same.
   */
  abstract readonly isMonotone: boolean;

  abstract membersIn(source: Source): Promise<MemberQuery>;
}

/** What gives rows of one schema among the blobs of a source. */
export abstract class RowsExpression<F extends ValueMap> extends Expression {
  abstract readonly schema: Schema<F>;

  abstract rowsIn(source: Source): Promise<RowsQuery>;

  membersIn(source: Source): Promise<MemberQuery> {
    return this.rowsIn(source);
  }
}

/** Rows that a mapping gives of the members it reads, and that are kept as the outcomes of those steps. */
export class Derivation<F extends ValueMap> extends RowsExpression<F> {
  readonly schema: Schema<F>;
  readonly collection: Expression;
  readonly mapping: Mapping<F>;
  readonly isMonotone: boolean;

  constructor(schema: Schema<F>, collection: Expression, mapping: Mapping<F>) {
    super();
    this.schema = schema;
    this.collection = collection;
    this.mapping = mapping;
    this.isMonotone = collection.isMonotone;
  }

  rowsIn(source: Source): Promise<RowsQuery> {
    return source.outcomeRowsOf(this);
  }
}

class RowsWhere<F extends ValueMap> extends RowsExpression<F> {
  readonly schema: Schema<F>;
  readonly isMonotone: boolean;
  readonly #rows: RowsExpression<F>;
  readonly #field: string;
  readonly #value: FieldValue;

  constructor(rows: RowsExpression<F>, field: string, value: ComparedValue) {
    super();
    requireFieldComparedWith(rows.schema, field, value);
    this.schema = rows.schema;
    this.isMonotone = rows.isMonotone;
    this.#rows = rows;
    this.#field = field;
    this.#value = fieldValueOf(rows.schema, field, value);
  }

  async rowsIn(source: Source): Promise<RowsQuery> {
    return { of: "rowsWhere", rows: await this.#rows.rowsIn(source), field: this.#field, value: this.#value };
  }
}

class RowsUnion<F extends ValueMap> extends RowsExpression<F> {
  readonly schema: Schema<F>;
  readonly isMonotone: boolean;
  readonly #rows: readonly RowsExpression<F>[];

  constructor(schema: Schema<F>, rows: readonly RowsExpression<F>[]) {
    super();
    this.schema = schema;
    this.isMonotone = rows.every((each) => each.isMonotone);
    this.#rows = rows;
  }

  async rowsIn(source: Source): Promise<RowsQuery> {
    const rows: RowsQuery[] = [];
    for (const each of this.#rows) rows.push(await each.rowsIn(source));
    return { of: "rowsUnion", rows };
  }
}

function requireCountOf(counted: "members" | "rows", value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${value} is no count of ${counted}`);
}

// A store reads what a collection is made of, which nothing outside this package can.
export let expressionOf: (collection: Collection) => Expression;
let rowsExpressionOf: <F extends ValueMap>(rows: UniformCollection<F>) => RowsExpression<F>;
let derivationOf: <F extends ValueMap>(index: Index<F>) => Derivation<F>;
let sourceOf: (collection: Collection) => Source | undefined;

export function boundSourceOf(collection: Collection): Source {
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

/**
 * A set of links, for an index to read the blob of each. Which they are is worked out among the
 * blobs of the source it is bound to, which gives each once. What is made of a collection is bound
 * to the same source.
 */
export class Collection {
  readonly #expression: Expression;
  readonly #source: Source | undefined;

  static {
    expressionOf = (collection) => collection.#expression;
    sourceOf = (collection) => collection.#source;
  }

  constructor(expression: Expression, source?: Source) {
    this.#expression = expression;
    this.#source = source;
  }

  /** The source is the one that `sourced` is bound to, whichever this one had. */
  boundTo(sourced: Collection): Collection {
    return new Collection(this.#expression, sourced.#source);
  }

  /**
   * How many blobs the source holds. Of a store it is how many it held when the source was taken:
   * a store only grows, so what is read of it while it holds as many is the same.
   */
  get blobCount(): number {
    return boundSourceOf(this).blobCount;
  }

  /**
   * True where each of its members among some blobs is one among any blobs that hold those as well,
   * as a later snapshot of a store holds those of an earlier one. Where it is false a member may be
   * gone among more blobs, and may as well stay: whatever reads groups is false, since a group is
   * another object once other rows hold its key, though what is read of the groups may keep every
   * member.
   */
  get isMonotone(): boolean {
    return this.#expression.isMonotone;
  }

  async memberCount(): Promise<number> {
    return boundSourceOf(this).memberCountOf(this.#expression);
  }

  /**
   * A collection bound to a source gives its members in the same order each time. That of the blobs
   * of a store is the order they were written.
   */
  async members(): Promise<Link<unknown>[]> {
    return boundSourceOf(this).membersOf(this.#expression);
  }

  /**
   * `count` of its members at the most, after the first `start` of `members`: going from one stretch
   * to the next gives each member once.
   */
  async membersFrom(start: number, count: number): Promise<Link<unknown>[]> {
    requireCountOf("members", start);
    requireCountOf("members", count);
    return boundSourceOf(this).membersOf(this.#expression, { start, count });
  }

  rowsTaking<F extends ValueMap>(schema: Schema<F>, paths: { readonly [N in keyof F]-?: ValuePath<F[N]> }): Index<F> {
    return new Index(new Derivation(schema, this.#expression, mappingTaking(schema, paths)), this.#source);
  }

  rowsOf<F extends ValueMap>(schema: Schema<F>): UniformCollection<F> {
    return new UniformCollection(new Derivation(schema, this.#expression, mappingOf(schema)), this.#source);
  }
}

/**
 * Every blob of a source, whatever its bytes are: an attachment and what a stranger sent as well as
 * an object of the store's own.
 */
export const heldBlobs: Collection = new Collection(
  new (class extends Expression {
    readonly isMonotone = true;

    async membersIn(source: Source): Promise<MemberQuery> {
      return source.blobs;
    }
  })(),
);

/**
 * The blob that a row links to under the field it is joined at, whatever its bytes are.
 * `rowsJoinedAt` gives it to an index that reads it, and reading such an index throws.
 */
export const linkedBlob: Collection = new Collection(
  new (class extends Expression {
    readonly isMonotone = true;

    membersIn(): Promise<MemberQuery> {
      return Promise.reject(
        new Error("an index that reads linkedBlob is what rows are joined to, and a source gives it no blob"),
      );
    }
  })(),
);

function requireLinkAt({ document }: Schema, field: string): void {
  const rowField = fieldOf(document, field);
  if (rowField?.type !== "link" || rowField.optional === true)
    throw new Error(`a row of ${document.title} may hold no link under ${field}`);
}

// The field that the links are put under is told by its name, and a name is not always one key to the
// compiler: a field named `10`, or one of a schema made with names that are worked out. So the type
// says of no link in the rows what it leads to.
type WithLinksToAnything<F> = {
  readonly [K in keyof F]: F[K] extends LinkValue<unknown> ? LinkValue<unknown> : F[K];
};

function rowsMappedAt<N extends string>(
  rows: UniformCollection<LinkedRow<N>>,
  field: N,
  mappingAt: (schema: Schema<LinkedRow<N>>, field: N) => Mapping<ValueMap>,
): UniformCollection<ValueMap> {
  const expression = rowsExpressionOf(rows);
  const { schema } = expression;
  requireLinkAt(schema, field);
  return new UniformCollection<ValueMap>(new Derivation(schema, expression, mappingAt(schema, field)), sourceOf(rows));
}

class ResultsBehind<F extends ValueMap> extends Expression {
  readonly isMonotone: boolean;
  readonly #rows: RowsExpression<F>;

  constructor(rows: RowsExpression<F>) {
    super();
    this.isMonotone = rows.isMonotone;
    this.#rows = rows;
  }

  async membersIn(source: Source): Promise<MemberQuery> {
    return { of: "results", rows: await this.#rows.rowsIn(source) };
  }
}

class BlobsLinkedAt<N extends string> extends Expression {
  readonly isMonotone: boolean;
  readonly #rows: RowsExpression<LinkedRow<N>>;
  readonly #field: N;

  constructor(rows: RowsExpression<LinkedRow<N>>, field: N) {
    super();
    this.isMonotone = rows.isMonotone;
    this.#rows = rows;
    this.#field = field;
  }

  async membersIn(source: Source): Promise<MemberQuery> {
    return { of: "linksAt", rows: await this.#rows.rowsIn(source), field: this.#field };
  }
}

function requireValueUnder({ document }: Schema, field: string): void {
  const rowField = fieldOf(document, field);
  if (rowField === undefined) throw new Error(`a row of ${document.title} has no field ${field}`);
  if (rowField.optional === true)
    throw new Error(`a row of ${document.title} may leave out ${field}, and each row grouped has a key`);
}

class GroupsBy<F extends ValueMap> extends Expression {
  readonly isMonotone = false;
  readonly #rows: RowsExpression<F>;
  readonly #field: string;

  constructor(rows: RowsExpression<F>, field: string) {
    super();
    this.#rows = rows;
    this.#field = field;
  }

  membersIn(source: Source): Promise<MemberQuery> {
    return source.groupsOf(this.#rows, this.#field);
  }
}

function sharedSchemaOf<F extends ValueMap>(
  first: UniformCollection<F>,
  others: readonly UniformCollection<F>[],
): Schema<F> {
  const schema = first.rowSchema;
  // The compiler takes two schemas whose fields fit each other as one.
  if (others.some((other) => other.rowSchema.link !== schema.link))
    throw new Error("the collections in a union hold rows of one schema, and one of these holds rows of another");
  return schema;
}

/**
 * The rows of a collection in one order, so that each has a place among them.
 * - They go by what each holds under the fields given, one field after another: a row that leaves
 *   the field out first, then numbers, then strings by their code points, then any other value by
 *   the bytes it is written as. A link goes as a string where the schema says the field holds one.
 * - Rows that hold the same under them all go by their links.
 */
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

  /** `count` of them at the most, after the first `start`. */
  async rowsFrom(start: number, count: number): Promise<EncodedObject<F>[]> {
    requireCountOf("rows", start);
    requireCountOf("rows", count);
    return this.#read({ start, count });
  }

  #read(stretch?: Stretch): Promise<EncodedObject<F>[]> {
    const rows = rowsExpressionOf(this.#rows);
    return boundSourceOf(this.#rows).objectsInOrder(rows, this.#by, stretch);
  }
}

/**
 * A collection whose members are objects of one schema, its rows.
 * - They are the set that the blobs of its source give, whatever the order those were written in
 *   and however often one was. Where the collection is monotone, the rows of an earlier snapshot
 *   are among those of a later one, so adding the rows of each blob as it is written comes to the
 *   same set. Where it is not, a row of an earlier snapshot may be none of a later one.
 * - A mapping that throws on a blob does not make the reading throw: anyone can send a blob that
 *   one fails on, and that would stop the other rows from being read. What needs every row reads
 *   the `results` for failures, and those of each collection that this one reads, where it holds
 *   that one: a module may keep to itself a collection that the one it gives reads.
 * - Rows are worked out when they are read, so what the source fails to read is thrown there.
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
    return this.#rows.schema;
  }

  /**
   * Its members are objects of `successSchema` and of `failureSchema`: the results of every step
   * that its rows are read of. Where its rows are those that hold a value, the steps are those of
   * the rows the value is asked of, so the results of rows that do not hold it are among them.
   */
  get results(): Collection {
    return new Collection(new ResultsBehind(this.#rows), sourceOf(this));
  }

  /**
   * The blobs are the store's own as far as the rows are: what a row that comes of a stranger's
   * object links to is whatever the stranger named.
   */
  linksAt<N extends string>(this: UniformCollection<LinkedRow<N>>, field: N): Collection {
    requireLinkAt(this.#rows.schema, field);
    return new Collection(new BlobsLinkedAt(this.#rows, field), sourceOf(this));
  }

  /**
   * Its members are objects of `groupSchema`, one for each value that the rows hold under `field`,
   * which every row of the schema holds a value under. A group holds every row of that value among
   * the blobs of the source, so it is worked out each time the collection is read. Its link is of
   * its key and those rows, so an index over the groups reads again each one that a row came into
   * or went out of.
   */
  groupedBy<N extends keyof F & string>(field: N): Collection {
    requireValueUnder(this.#rows.schema, field);
    return new Collection(new GroupsBy(this.#rows, field), sourceOf(this));
  }

  /**
   * The value is no part of a mapping: the rows that hold it are found among those kept when they
   * are read, so asking for another value takes no step.
   */
  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): UniformCollection<F> {
    return new UniformCollection(new RowsWhere(this.#rows, field, value), sourceOf(this));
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
    linked: Index<G>,
  ): UniformCollection<F & G> {
    const rows = this.#rows;
    const { document } = rows.schema;
    requireLinkAt(rows.schema, field);
    const linkedFields = linked.rowSchema.document.fields;
    const sharedName = Object.keys(linkedFields).find((name) => fieldOf(document, name) !== undefined);
    if (sharedName !== undefined) throw new Error(`the rows joined both have a field ${sharedName}`);
    const { collection, mapping } = derivationOf(linked);
    if (collection !== expressionOf(linkedBlob))
      throw new Error("rows are joined to those of an index that reads linkedBlob, and this one reads something else");
    const schema = encodeSchema({ title: "", fields: { ...document.fields, ...linkedFields } });
    const derivation = new Derivation(schema, rows, mappingJoinedAt(rows.schema, field, mapping, schema));
    // `linked` reads the blob each row links to and no blob of a source, so a source it is bound to
    // is none of the join's.
    return new UniformCollection<ValueMap>(derivation, sourceOf(this)) as UniformCollection<F & G>;
  }

  union(...others: readonly UniformCollection<F>[]): UniformCollection<F> {
    const rows = new RowsUnion(sharedSchemaOf(this, others), [this, ...others].map(rowsExpressionOf));
    return new UniformCollection(rows, sharedSourceOf([this, ...others]));
  }

  /**
   * The order they come in when gone through is no part of what a collection gives, and this is how
   * to ask for one.
   */
  orderedBy<N extends keyof F & string>(...by: readonly N[]): OrderedRows<F> {
    return new OrderedRows(this, by);
  }

  async *[Symbol.asyncIterator](): AsyncIterator<EncodedObject<F>> {
    yield* await boundSourceOf(this).objectsOf(this.#rows);
  }
}

/** A uniform collection whose rows one mapping works out of the members of the collection it reads. */
export class Index<F extends ValueMap> extends UniformCollection<F> {
  readonly #derivation: Derivation<F>;

  static {
    derivationOf = (index) => index.#derivation;
  }

  constructor(derivation: Derivation<F>, source?: Source) {
    super(derivation, source);
    this.#derivation = derivation;
  }

  /**
   * It says how the rows come of a blob that is read. Which blobs those are is no part of it, so an
   * index over another collection has the same.
   */
  get definition(): EncodedObject {
    return this.#derivation.mapping.definition;
  }

  override boundTo(sourced: Collection): Index<F> {
    return new Index(this.#derivation, sourceOf(sourced));
  }
}

export function indexOver<F extends ValueMap>(collection: Collection, { name, rows }: NamedFunction<F>): Index<F> {
  return new Index(new Derivation(rows, expressionOf(collection), mappingNamed(name, rows)), sourceOf(collection));
}

export const heldObjectSchema = schema("Held Object", { schema: link<Schema>(), object: link() });

/** An object written to itself has its own link as that of its schema. */
export const heldObjects = heldBlobs.rowsTaking(heldObjectSchema, {
  schema: anyMemberObject.schema,
  object: anyMemberObject.link,
});

/**
 * The objects that name `schema` among the blobs read, whether they fit it or not, and wherever
 * they came from: anyone can send a bundle with an object of any schema in it.
 */
export function heldObjectsOf(schema: Schema): Collection {
  return heldObjects.rowsWhere("schema", new LinkValue(schema.link)).linksAt("object");
}

export const heldRecords: UniformCollection<RecordData> = heldObjectsOf(recordSchema).rowsOf(recordSchema);

/**
 * The statements the store recorded, in the order their Records come among the blobs of the
 * source. One of the same schema that only came to the store, as in a bundle, is not one of these.
 */
export const recordedStatements: Collection = heldRecords.linksAt("object");
