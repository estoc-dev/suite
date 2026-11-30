import {
  type EncodedObject,
  encodeSchema,
  type Link,
  LinkValue,
  type Reader,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import { link, schema } from "@estoc/schema";
import {
  anyMemberObject,
  type ComparedValue,
  fieldOf,
  type IndexDefinition,
  indexDefinitionOf,
  requireFieldComparedWith,
  type ValueComparedWith,
  type ValuePath,
} from "./definition.ts";
import { fieldValueOf } from "./field-value.ts";
import {
  type HeldBlob,
  type LinkedRow,
  type Mapping,
  mappingJoinedAt,
  mappingNamed,
  mappingOf,
  mappingOfEachInClosureAt,
  mappingOfEachLinkFrom,
  mappingTaking,
  mappingWhere,
  memberSchema,
} from "./mapping.ts";
import { type RecordData, recordSchema } from "./record.ts";
import type { Reading, Source } from "./source.ts";
import type { FieldValue, MemberQuery, RowsQuery, Stretch } from "./sqlite-backend.ts";

export type FieldNames<F> = readonly (keyof F & string)[];

/**
 * What gives the members of a collection among the blobs of whatever source it is read of. A
 * collection is one of these with the source it is bound to, where it has one.
 */
export abstract class Expression {
  abstract membersIn(reading: Reading): Promise<MemberQuery>;
}

/** What gives rows of one schema among the blobs of a source. */
export abstract class RowsExpression<F extends ValueMap> extends Expression {
  abstract readonly schema: Schema<F>;
  readonly #linkedBlobsByField = new Map<string, Expression>();
  #results: Expression | undefined;

  abstract rowsIn(reading: Reading): Promise<RowsQuery>;

  membersIn(reading: Reading): Promise<MemberQuery> {
    return this.rowsIn(reading);
  }

  get results(): Expression {
    this.#results ??= new ResultsBehind(this);
    return this.#results;
  }

  linksAt<N extends string>(this: RowsExpression<LinkedRow<N>>, field: N): Expression {
    // What reads the same links of the same rows reads one expression, so that in a union each blob is
    // read once for all of them.
    const kept = this.#linkedBlobsByField.get(field);
    if (kept !== undefined) return kept;
    requireLinkAt(this.schema, field);
    const linkedBlobs = new BlobsLinkedAt(this, field);
    this.#linkedBlobsByField.set(field, linkedBlobs);
    return linkedBlobs;
  }
}

interface Part<F extends ValueMap> {
  /** What gives the members that `mapping` reads. */
  readonly collection: Expression;
  readonly mapping: Mapping<F>;
}

/** Rows that mappings give of the members they read, and that are kept as the outcomes of those steps. */
export class Derivation<F extends ValueMap> extends RowsExpression<F> {
  readonly schema: Schema<F>;
  /** In the order they were given in, which the definition keeps whatever each of them reads. */
  readonly parts: readonly Part<F>[];
  readonly partsByCollection: ReadonlyMap<Expression, readonly Part<F>[]>;
  readonly definition: IndexDefinition;

  constructor(schema: Schema<F>, parts: readonly Part<F>[]) {
    super();
    this.schema = schema;
    this.parts = parts;
    const partsByCollection = new Map<Expression, Part<F>[]>();
    for (const part of parts)
      partsByCollection.set(part.collection, [...(partsByCollection.get(part.collection) ?? []), part]);
    this.partsByCollection = partsByCollection;
    this.definition = indexDefinitionOf(
      schema,
      parts.map(({ mapping }) => mapping.definition),
    );
  }

  rowsIn(reading: Reading): Promise<RowsQuery> {
    return reading.outcomeRowsOf(this);
  }
}

/**
 * Those of the rows of `rows` that hold a value under a field. No step is taken for them and none
 * kept: which they are is asked of what is kept for `rows` when they are read.
 */
class RowsWhere<F extends ValueMap> extends RowsExpression<F> {
  readonly schema: Schema<F>;
  readonly #rows: RowsExpression<F>;
  readonly #field: string;
  readonly #value: FieldValue;

  constructor(rows: RowsExpression<F>, field: string, value: ComparedValue) {
    super();
    requireFieldComparedWith(rows.schema, field, value);
    this.schema = rows.schema;
    this.#rows = rows;
    this.#field = field;
    this.#value = fieldValueOf(rows.schema, field, value);
  }

  async rowsIn(reading: Reading): Promise<RowsQuery> {
    return { of: "rowsWhere", rows: await this.#rows.rowsIn(reading), field: this.#field, value: this.#value };
  }
}

class RowsUnion<F extends ValueMap> extends RowsExpression<F> {
  readonly schema: Schema<F>;
  readonly #rows: readonly RowsExpression<F>[];

  constructor(schema: Schema<F>, rows: readonly RowsExpression<F>[]) {
    super();
    this.schema = schema;
    this.#rows = rows;
  }

  async rowsIn(reading: Reading): Promise<RowsQuery> {
    const rows: RowsQuery[] = [];
    for (const each of this.#rows) rows.push(await each.rowsIn(reading));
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

  async memberCount(): Promise<number> {
    return boundSourceOf(this).read((reading) => reading.memberCountOf(this.#expression));
  }

  /**
   * `count` of its members at the most, after the first `start`. A collection bound to a source
   * gives its members in the same order each time, so going from one stretch to the next gives each
   * member once. That of the blobs of a store is the order they were written, and that of a union
   * is one of its parts after another.
   */
  async membersFrom(start: number, count: number): Promise<Link<unknown>[]> {
    requireCountOf("members", start);
    requireCountOf("members", count);
    return boundSourceOf(this).read((reading) => reading.membersOf(this.#expression, { start, count }));
  }

  rowsTaking<F extends ValueMap>(schema: Schema<F>, paths: { readonly [N in keyof F]-?: ValuePath<F[N]> }): Index<F> {
    const mapping = mappingTaking(schema, paths);
    return new Index(new Derivation(schema, [{ collection: this.#expression, mapping }]), this.#source);
  }

  membersWhere<T>(path: ValuePath<T>, value: ValueComparedWith<T>): Collection {
    const mapping = mappingWhere(path, value);
    const members = new Derivation(memberSchema, [{ collection: this.#expression, mapping }]);
    return new UniformCollection(members, this.#source).linksAt("member");
  }

  rowsOf<F extends ValueMap>(schema: Schema<F>): UniformCollection<F> {
    const derivation = new Derivation(schema, [{ collection: this.#expression, mapping: mappingOf(schema) }]);
    return new UniformCollection(derivation, this.#source);
  }
}

/**
 * Every blob of a source, whatever its bytes are: an attachment and what a stranger sent as well as
 * an object of the store's own.
 */
export const heldBlobs: Collection = new Collection(
  new (class extends Expression {
    async membersIn(reading: Reading): Promise<MemberQuery> {
      return reading.blobs;
    }
  })(),
);

/**
 * The blob that a row links to under the field it is joined at, whatever its bytes are.
 * `rowsJoinedAt` gives it to an index that reads it, and reading such an index throws.
 */
export const linkedBlob: Collection = new Collection(
  new (class extends Expression {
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
  const derivation = new Derivation(schema, [{ collection: expression, mapping: mappingAt(schema, field) }]);
  return new UniformCollection<ValueMap>(derivation, sourceOf(rows));
}

class ResultsBehind<F extends ValueMap> extends Expression {
  readonly #rows: RowsExpression<F>;

  constructor(rows: RowsExpression<F>) {
    super();
    this.#rows = rows;
  }

  async membersIn(reading: Reading): Promise<MemberQuery> {
    return { of: "results", rows: await this.#rows.rowsIn(reading) };
  }
}

class BlobsLinkedAt<N extends string> extends Expression {
  readonly #rows: RowsExpression<LinkedRow<N>>;
  readonly #field: N;

  constructor(rows: RowsExpression<LinkedRow<N>>, field: N) {
    super();
    this.#rows = rows;
    this.#field = field;
  }

  async membersIn(reading: Reading): Promise<MemberQuery> {
    return { of: "linksAt", rows: await this.#rows.rowsIn(reading), field: this.#field };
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
    return boundSourceOf(this.#rows).read((reading) => reading.objectsInOrder(rows, this.#by, stretch));
  }
}

/**
 * A collection whose members are objects of one schema, its rows.
 * - They are the set that what it reads gives, so going through all of that and adding each as it
 *   is written come to the same rows, whatever the order and however often one is added.
 * - A part that throws on a blob does not make the reading throw: anyone can send a blob that a
 *   part fails on, and that would stop the other rows from being read. What needs every row reads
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
    return new Collection(this.#rows.results, sourceOf(this));
  }

  /**
   * The blobs are the store's own as far as the rows are: what a row that comes of a stranger's
   * object links to is whatever the stranger named.
   */
  linksAt<N extends string>(this: UniformCollection<LinkedRow<N>>, field: N): Collection {
    return new Collection(this.#rows.linksAt(field), sourceOf(this));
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
    const linkedParts = derivationOf(linked).parts;
    if (linkedParts.some(({ collection }) => collection !== expressionOf(linkedBlob)))
      throw new Error("rows are joined to those of an index that reads linkedBlob, and this one reads something else");
    const schema = encodeSchema({ title: "", fields: { ...document.fields, ...linkedFields } });
    const parts = linkedParts.map(
      ({ mapping }): Part<ValueMap> => ({
        collection: rows,
        mapping: mappingJoinedAt(rows.schema, field, mapping, schema),
      }),
    );
    // `linked` reads the blob each row links to and no blob of a source, so a source it is bound to
    // is none of the join's.
    return new UniformCollection<ValueMap>(new Derivation(schema, parts), sourceOf(this)) as UniformCollection<F & G>;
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

  /** In the order of the members that gave them. */
  async *[Symbol.asyncIterator](): AsyncIterator<EncodedObject<F>> {
    yield* await boundSourceOf(this).read((reading) => reading.objectsOf(this.#rows));
  }
}

/**
 * A uniform collection whose rows its parts work out, each of the members of the collection it
 * reads. Indexes put together are an index of the parts of them all.
 */
export class Index<F extends ValueMap> extends UniformCollection<F> {
  readonly #derivation: Derivation<F>;

  static {
    derivationOf = (index) => index.#derivation;
  }

  constructor(derivation: Derivation<F>, source?: Source) {
    super(derivation, source);
    this.#derivation = derivation;
  }

  get definition(): IndexDefinition {
    return this.#derivation.definition;
  }

  override boundTo(sourced: Collection): Index<F> {
    return new Index(this.#derivation, sourceOf(sourced));
  }

  override union(...others: readonly Index<F>[]): Index<F>;
  override union(...others: readonly UniformCollection<F>[]): UniformCollection<F>;
  override union(...others: readonly UniformCollection<F>[]): UniformCollection<F> {
    if (!others.every((other) => other instanceof Index)) return super.union(...others);
    const parts = [this, ...others].flatMap((index) => derivationOf(index).parts);
    return new Index(new Derivation(sharedSchemaOf(this, others), parts), sharedSourceOf([this, ...others]));
  }
}

/**
 * - The rows are to depend on the closure of what is read alone, which is all that `reader` gives,
 *   as the rows of a blob are kept for wherever it is read. What depends on what else is written,
 *   such as whether something replaced an object, is worked out from the rows when they are read.
 * - What `rows` did with a blob is kept under `name` and `schema`: the rows it gave, or that it
 *   threw and the message of what it threw. Any function given with the same two is taken to do
 *   the same with that blob. Nothing checks that it does, so a function that would give other rows
 *   of some blob, throw where the other gave rows, or throw with another message, as after a change
 *   to what it calls, is given under another name.
 * - What the fields of a row link to is in that closure. Reading a blob fails, as where `rows`
 *   throws, when a row of it links to any other blob, so what the fields of a row link to is read
 *   wherever the blob it is of is.
 */
export function indexOver<F extends ValueMap>(
  collection: Collection,
  schema: Schema<F>,
  name: string,
  rows: (blob: HeldBlob, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Index<F> {
  const mapping = mappingNamed(name, schema, rows);
  return new Index(new Derivation(schema, [{ collection: expressionOf(collection), mapping }]), sourceOf(collection));
}

export const heldObjectSchema = schema("Held Object", { schema: link<Schema>(), object: link() });

/** An object written to itself has its own link as that of its schema. */
export const heldObjects = heldBlobs.rowsTaking(heldObjectSchema, {
  schema: anyMemberObject.schema,
  object: anyMemberObject.link,
});

const heldObjectsBySchema = new Map<Link<Schema>, Collection>();

/**
 * The objects that name `schema` among the blobs read, whether they fit it or not, and wherever
 * they came from: anyone can send a bundle with an object of any schema in it.
 */
export function heldObjectsOf(schema: Schema): Collection {
  // What reads the objects of one schema reads one collection: in a union each of them is read once, and
  // which they are is worked out once for all that read them.
  const kept = heldObjectsBySchema.get(schema.link);
  if (kept !== undefined) return kept;
  const objects = heldBlobs.membersWhere(anyMemberObject.schema, new LinkValue(schema.link));
  heldObjectsBySchema.set(schema.link, objects);
  return objects;
}

export const heldRecords: UniformCollection<RecordData> = heldObjectsOf(recordSchema).rowsOf(recordSchema);

/**
 * The statements the store recorded. One of the same schema that only came to the store, as in a
 * bundle, is not one of these.
 */
export const recordedStatements: Collection = heldRecords.linksAt("object");
