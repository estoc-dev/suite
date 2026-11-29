import {
  type EncodedObject,
  encodeObject,
  encodeSchema,
  type Link,
  LinkValue,
  linksIn,
  type Reader,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import {
  anyMemberObject,
  comparisonAlong,
  fieldOf,
  type IndexDefinition,
  indexDefinitionOf,
  memberObjectOf,
  type PartDefinition,
  partAlong,
  rowReaderOf,
  type ValueComparedWith,
  type ValuePath,
} from "./definition.ts";
import type { DerivedObjects } from "./derived-objects.ts";
import { type RecordData, recordSchema } from "./record.ts";
import { rowsSortedBy } from "./sorted-rows.ts";
import type { BlobSet, Source } from "./source.ts";

export type FieldNames<F> = readonly (keyof F & string)[];

/**
 * What gives the members of a collection among the blobs of whatever source it is read of. A
 * collection is one of these with the source it is bound to, where it has one.
 */
export abstract class Expression {
  abstract listingIn(blobSet: BlobSet): Promise<Listing>;
}

/**
 * What gives the rows of one blob, whichever collection the blob is a member of. What it gives of a
 * blob is kept under the mapping itself, so two that give the same are each kept apart.
 */
export interface Mapping<F extends ValueMap> {
  /** Left out where a function gives the rows. */
  readonly definition?: PartDefinition;
  rowsOf(blob: BlobWithClosure): AsyncIterable<EncodedObject<F>>;
}

interface Part<F extends ValueMap> {
  /** What gives the members that `mapping` reads. */
  readonly collection: Expression;
  readonly mapping: Mapping<F>;
}

export class Derivation<F extends ValueMap> extends Expression {
  readonly schema: Schema<F>;
  /** In the order they were given in, which the definition keeps whatever each of them reads. */
  readonly parts: readonly Part<F>[];
  readonly partsByCollection: ReadonlyMap<Expression, readonly Part<F>[]>;
  readonly definition: IndexDefinition | undefined;
  readonly #linkedBlobsByField = new Map<string, Expression>();
  #results: Expression | undefined;

  constructor(schema: Schema<F>, parts: readonly Part<F>[]) {
    super();
    this.schema = schema;
    this.parts = parts;
    const partsByCollection = new Map<Expression, Part<F>[]>();
    for (const part of parts)
      partsByCollection.set(part.collection, [...(partsByCollection.get(part.collection) ?? []), part]);
    this.partsByCollection = partsByCollection;
    const definitions = parts.map(({ mapping }) => mapping.definition);
    this.definition = definitions.every((definition) => definition !== undefined)
      ? indexDefinitionOf(schema, definitions)
      : undefined;
  }

  listingIn(blobSet: BlobSet): Promise<Listing> {
    return blobSet.rowsOf(this);
  }

  get results(): Expression {
    // What reads the results of the same rows reads one expression.
    this.#results ??= new DerivationResults(this);
    return this.#results;
  }

  linksAt<N extends string>(this: Derivation<LinkedRow<N>>, field: N): Expression {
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

// A store reads what a collection is made of, which nothing outside this package can.
export let expressionOf: (collection: Collection) => Expression;
export let derivationOf: <F extends ValueMap>(rows: UniformCollection<F>) => Derivation<F>;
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

  rowsTaking<F extends ValueMap>(schema: Schema<F>, paths: { readonly [N in keyof F]-?: ValuePath<F[N]> }): Index<F> {
    const definition = partAlong(paths);
    const rowOf = rowReaderOf(schema, definition);
    const mapping: Mapping<F> = {
      definition,
      async *rowsOf(blob) {
        const row = await rowOf(blob);
        if (row !== undefined) yield encodeObject(schema, row as F);
      },
    };
    return new Index(new Derivation(schema, [{ collection: this.#expression, mapping }]), this.#source);
  }

  membersWhere<T>(path: ValuePath<T>, value: ValueComparedWith<T>): Collection {
    const isSelected = comparisonAlong(path, value);
    const mapping: Mapping<DataOf<typeof memberSchema>> = {
      async *rowsOf(blob) {
        if (await isSelected(blob)) yield encodeObject(memberSchema, { member: new LinkValue(blob.link) });
      },
    };
    const members = new Derivation(memberSchema, [{ collection: this.#expression, mapping }]);
    return new UniformCollection(members, this.#source).linksAt("member");
  }

  rowsOf<F extends ValueMap>(schema: Schema<F>): UniformCollection<F> {
    return new UniformCollection(derivationOfRows(this.#expression, schema), this.#source);
  }
}

const memberSchema = schema("Member", { member: link() });

/** The members that an expression gives among the blobs of one source. */
export interface Listing<T = unknown> {
  readonly links: readonly Link<T>[];
  /** Of a member or a blob in the closure of one. A row is not written to a store, so its bytes come of here. */
  bytesOf(link: Link<unknown>): Uint8Array | undefined;
}

export interface HeldBlob {
  readonly link: Link<unknown>;
  readonly bytes: Uint8Array;
}

/**
 * Every blob of a source, whatever its bytes are: an attachment and what a stranger sent as well as
 * an object of the store's own.
 */
export const heldBlobs: Collection = new Collection(
  new (class extends Expression {
    listingIn(blobSet: BlobSet): Promise<Listing> {
      return blobSet.blobs();
    }
  })(),
);

/**
 * The blob that a row links to under the field it is joined at, whatever its bytes are.
 * `rowsJoinedAt` gives it to an index that reads it, and reading such an index throws.
 */
export const linkedBlob: Collection = new Collection(
  new (class extends Expression {
    listingIn(): Promise<Listing> {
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

type LinkedRow<N extends string> = Readonly<Record<N, LinkValue<unknown>>>;

// The field that the links are put under is told by its name, and a name is not always one key to the
// compiler: a field named `10`, or one of a schema made with names that are worked out. So the type
// says of no link in the rows what it leads to.
type WithLinksToAnything<F> = {
  readonly [K in keyof F]: F[K] extends LinkValue<unknown> ? LinkValue<unknown> : F[K];
};

function rowsOfEachLinked<N extends string>(
  rows: UniformCollection<LinkedRow<N>>,
  field: N,
  linksOf: (linkedBlob: BlobWithClosure) => Iterable<Link<unknown>>,
): UniformCollection<ValueMap> {
  const { schema } = derivationOf(rows);
  requireLinkAt(schema, field);
  const mapping: Mapping<ValueMap> = {
    async *rowsOf(blob) {
      const row = await blob.objectOf(schema);
      if (row === undefined) return;
      for (const link of linksOf(await blob.blobAt(row.data[field].link)))
        yield encodeObject(schema, { ...row.data, [field]: new LinkValue(link) });
    },
  };
  // A schema says that a field holds a link, and not what the link leads to, so the rows given are
  // of the schema of the rows read.
  const derivation = new Derivation(schema, [{ collection: derivationOf(rows), mapping }]);
  return new UniformCollection<ValueMap>(derivation, sourceOf(rows));
}

function derivationOfRows<F extends ValueMap>(rows: Expression, schema: Schema<F>): Derivation<F> {
  const mapping: Mapping<F> = {
    async *rowsOf(blob) {
      const row = await blob.objectOf(schema);
      if (row !== undefined) yield row;
    },
  };
  return new Derivation(schema, [{ collection: rows, mapping }]);
}

class DerivationResults<F extends ValueMap> extends Expression {
  readonly #derivation: Derivation<F>;

  constructor(derivation: Derivation<F>) {
    super();
    this.#derivation = derivation;
  }

  async listingIn(blobSet: BlobSet): Promise<Listing> {
    return (await blobSet.rowsOf(this.#derivation)).results;
  }
}

class BlobsLinkedAt<N extends string> extends Expression {
  readonly #derivation: Derivation<LinkedRow<N>>;
  readonly #field: N;

  constructor(derivation: Derivation<LinkedRow<N>>, field: N) {
    super();
    this.#derivation = derivation;
    this.#field = field;
  }

  async listingIn(blobSet: BlobSet): Promise<Listing> {
    return (await blobSet.rowsOf(this.#derivation)).linksAt(this.#field);
  }
}

function derivationOfUnion<F extends ValueMap>(
  first: UniformCollection<F>,
  others: readonly UniformCollection<F>[],
): Derivation<F> {
  const { schema } = derivationOf(first);
  // The compiler takes two schemas whose fields fit each other as one.
  if (others.some((other) => derivationOf(other).schema.link !== schema.link))
    throw new Error("the collections in a union hold rows of one schema, and one of these holds rows of another");
  return new Derivation(
    schema,
    [first, ...others].flatMap((rows) => derivationOf(rows).parts),
  );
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
  readonly #derivation: Derivation<F>;

  static {
    derivationOf = (rows) => rows.#derivation;
  }

  constructor(derivation: Derivation<F>, source?: Source) {
    super(derivation, source);
    this.#derivation = derivation;
  }

  override boundTo(sourced: Collection): UniformCollection<F> {
    return new UniformCollection(this.#derivation, sourceOf(sourced));
  }

  get rowSchema(): Schema<F> {
    return this.#derivation.schema;
  }

  /** Its members are objects of `successSchema` and of `failureSchema`. */
  get results(): Collection {
    return new Collection(this.#derivation.results, sourceOf(this));
  }

  /**
   * The blobs are the store's own as far as the rows are: what a row that comes of a stranger's
   * object links to is whatever the stranger named.
   */
  linksAt<N extends string>(this: UniformCollection<LinkedRow<N>>, field: N): Collection {
    return new Collection(this.#derivation.linksAt(field), sourceOf(this));
  }

  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): UniformCollection<F> {
    const { schema } = this.#derivation;
    return this.membersWhere(memberObjectOf(schema).field(field), value).rowsOf(schema);
  }

  rowsOfEachLinkFrom<N extends string>(
    this: UniformCollection<LinkedRow<N>>,
    field: N,
  ): UniformCollection<WithLinksToAnything<F>> {
    return rowsOfEachLinked(this, field, (linkedBlob) => linkedBlob.links) as UniformCollection<WithLinksToAnything<F>>;
  }

  rowsOfEachInClosureAt<N extends string>(
    this: UniformCollection<LinkedRow<N>>,
    field: N,
  ): UniformCollection<WithLinksToAnything<F>> {
    return rowsOfEachLinked(this, field, (linkedBlob) => linkedBlob.closure.keys()) as UniformCollection<
      WithLinksToAnything<F>
    >;
  }

  rowsJoinedAt<N extends string, G extends ValueMap>(
    this: UniformCollection<LinkedRow<N>>,
    field: N,
    linked: Index<G>,
  ): UniformCollection<F & G> {
    const derivation = this.#derivation;
    const { document } = derivation.schema;
    requireLinkAt(derivation.schema, field);
    const linkedFields = linked.rowSchema.document.fields;
    const sharedName = Object.keys(linkedFields).find((name) => fieldOf(document, name) !== undefined);
    if (sharedName !== undefined) throw new Error(`the rows joined both have a field ${sharedName}`);
    const linkedParts = linked.#derivation.parts;
    if (linkedParts.some(({ collection }) => collection !== expressionOf(linkedBlob)))
      throw new Error("rows are joined to those of an index that reads linkedBlob, and this one reads something else");
    const schema = encodeSchema({ title: "", fields: { ...document.fields, ...linkedFields } });
    const parts = linkedParts.map(
      ({ mapping: linkedMapping }): Part<ValueMap> => ({
        collection: derivation,
        mapping: {
          async *rowsOf(blob) {
            const row = await blob.objectOf(derivation.schema);
            if (row === undefined) return;
            const linkedBlob = await blob.blobAt(row.data[field].link);
            for await (const linkedRow of linkedMapping.rowsOf(linkedBlob))
              yield encodeObject(schema, { ...row.data, ...linkedRow.data });
          },
        },
      }),
    );
    // `linked` reads the blob each row links to and no blob of a source, so a source it is bound to
    // is none of the join's.
    return new UniformCollection<ValueMap>(new Derivation(schema, parts), sourceOf(this)) as UniformCollection<F & G>;
  }

  union(...others: readonly UniformCollection<F>[]): UniformCollection<F> {
    return new UniformCollection(derivationOfUnion(this, others), sharedSourceOf([this, ...others]));
  }

  /**
   * The order they come in when gone through is no part of what a collection gives, and this is how
   * to ask for one.
   */
  async *orderedBy<N extends keyof F & string>(...by: readonly N[]): AsyncIterable<EncodedObject<F>> {
    yield* rowsSortedBy((await this.#derivedObjects()).objects, by, this.#derivation.schema);
  }

  async *[Symbol.asyncIterator](): AsyncIterator<EncodedObject<F>> {
    yield* (await this.#derivedObjects()).objects;
  }

  #derivedObjects(): Promise<DerivedObjects<F>> {
    return boundSourceOf(this).read((blobSet) => blobSet.rowsOf(this.#derivation));
  }
}

/** A uniform collection whose rows its parts work out, each of the members of the collection it reads. */
export class Index<F extends ValueMap> extends UniformCollection<F> {
  /**
   * It says the paths that give the rows, so an index has one only where paths give the rows of
   * each of its parts.
   */
  get definition(): IndexDefinition | undefined {
    return derivationOf(this).definition;
  }

  override boundTo(sourced: Collection): Index<F> {
    return new Index(derivationOf(this), sourceOf(sourced));
  }

  override union(...others: readonly Index<F>[]): Index<F>;
  override union(...others: readonly UniformCollection<F>[]): UniformCollection<F>;
  override union(...others: readonly UniformCollection<F>[]): UniformCollection<F> {
    const derivation = derivationOfUnion(this, others);
    const source = sharedSourceOf([this, ...others]);
    return others.every((other) => other instanceof Index)
      ? new Index(derivation, source)
      : new UniformCollection(derivation, source);
  }
}

/**
 * - The rows are to depend on the closure of what is read alone, which is all that `reader` gives,
 *   as the rows of a blob are kept for wherever it is read. What depends on what else is written,
 *   such as whether something replaced an object, is worked out from the rows when they are read.
 * - What the fields of a row link to is in that closure. Reading a blob fails, as where `rows`
 *   throws, when a row of it links to any other blob, so what the fields of a row link to is read
 *   wherever the blob it is of is.
 */
export function indexOver<F extends ValueMap>(
  collection: Collection,
  schema: Schema<F>,
  rows: (blob: HeldBlob, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Index<F> {
  const mapping: Mapping<F> = {
    async *rowsOf({ link, bytes, reader, closure }) {
      for await (const row of rows({ link, bytes }, reader)) {
        const object = encodeObject(schema, row);
        for (const linked of linksIn(object.data))
          if (!closure.has(linked)) throw new Error(`a row of ${link} links to ${linked}, which is not in its closure`);
        yield object;
      }
    },
  };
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
