import {
  encodeObject,
  encodeSchema,
  type Link,
  LinkValue,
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
import { type RecordData, recordSchema } from "./record.ts";
import type { BlobSet } from "./scan.ts";

export type FieldNames<F> = readonly (keyof F & string)[];

interface Part<F> {
  readonly collection: Collection;
  /** Left out where a function gives the rows. */
  readonly definition?: PartDefinition;
  rowsOf(blob: BlobWithClosure): AsyncIterable<F>;
}

export interface ItemFailure {
  readonly item: Link<unknown>;
  readonly error: unknown;
}

/** What a part throws where it failed on a blob that the one it was given links to. */
export class LinkedBlobError extends Error {
  readonly failure: ItemFailure;

  constructor(failure: ItemFailure) {
    super(`a part failed on ${failure.item}`, { cause: failure.error });
    this.failure = failure;
  }
}

export class Derivation<F extends ValueMap> {
  readonly schema: Schema<F>;
  /** In the order they were given in, which the definition keeps whatever each of them reads. */
  readonly parts: readonly Part<F>[];
  readonly partsByCollection: ReadonlyMap<Collection, readonly Part<F>[]>;
  readonly definition: IndexDefinition | undefined;

  constructor(schema: Schema<F>, parts: readonly Part<F>[]) {
    this.schema = schema;
    this.parts = parts;
    const partsByCollection = new Map<Collection, Part<F>[]>();
    for (const part of parts)
      partsByCollection.set(part.collection, [...(partsByCollection.get(part.collection) ?? []), part]);
    this.partsByCollection = partsByCollection;
    const definitions = parts.map(({ definition }) => definition);
    this.definition = definitions.every((definition) => definition !== undefined)
      ? indexDefinitionOf(schema, definitions)
      : undefined;
  }
}

// The scan of a store reads what a uniform collection is made of, which nothing outside this package can.
export let derivationOf: <F extends ValueMap>(rows: UniformCollection<F>) => Derivation<F>;

/** It is not among what the package exports, so only a collection made here says how its members are listed. */
export const listingIn: unique symbol = Symbol("listingIn");

/**
 * A set of links, for an index to read the blob of each. Which they are is worked out in a scan,
 * which gives each once.
 */
export abstract class Collection {
  /**
   * What it gives in a later scan of a store starts with the links it gave in an earlier one, in
   * that order: an index reads only those after the ones it read before.
   */
  abstract [listingIn](blobSet: BlobSet): Promise<Listing>;

  /**
   * - A row of each blob that this gives, where the blob is an object that every path takes a value
   *   of: it holds under each field what the path of the field takes. The paths say all of it, so
   *   the index has a definition, which is the same whatever this is.
   * - Where a blob names the schema that a path takes it as and does not fit it, the index fails on
   *   that blob, and not on the row that links to it.
   * - The failures of an index that this takes links of stay failures of the one given, each on the
   *   item it was on.
   * - Its rows are the store's own as far as those blobs are.
   */
  rowsTaking<F extends ValueMap>(schema: Schema<F>, paths: { readonly [N in keyof F]-?: ValuePath<F[N]> }): Index<F> {
    const definition = partAlong(paths);
    const rowOf = rowReaderOf(schema, definition);
    const part: Part<F> = {
      collection: this,
      definition,
      async *rowsOf(blob) {
        const row = await rowOf(blob);
        if (row !== undefined) yield row as F;
      },
    };
    return new Index(new Derivation(schema, [part]));
  }

  /**
   * - The blobs of this that `path` takes `value` of. So a blob that is not an object is not among
   *   them, nor one that the path does not take as its schema, nor one that leaves the field out.
   * - Where a blob names the schema that the path takes it as and does not fit it, the collection
   *   given fails on that blob. What this failed on is among its failures as well.
   */
  membersWhere<T>(path: ValuePath<T>, value: ValueComparedWith<T>): Collection {
    const isSelected = comparisonAlong(path, value);
    const part: Part<DataOf<typeof memberSchema>> = {
      collection: this,
      async *rowsOf(blob) {
        if (await isSelected(blob)) yield { member: new LinkValue(blob.link) };
      },
    };
    return new UniformCollection(new Derivation(memberSchema, [part])).linksAt("member");
  }
}

const memberSchema = schema("Member", { member: link() });

/**
 * A collection with its members written down: it gives these whatever blobs it is listed among. So
 * what reads it reads the same members at every scan.
 */
export abstract class Listing<T = unknown> extends Collection {
  abstract readonly links: readonly Link<T>[];
  abstract readonly failures: readonly ItemFailure[];
  /** Of a member or a blob in the closure of one. A row is not written to a store, so its bytes come of here. */
  abstract bytesOf(link: Link<unknown>): Uint8Array | undefined;

  [listingIn](): Promise<Listing> {
    return Promise.resolve(this);
  }
}

export interface HeldBlob {
  readonly link: Link<unknown>;
  readonly bytes: Uint8Array;
}

/**
 * Every blob that a scan is over, whatever its bytes are: an attachment and what a stranger sent as
 * well as an object of the store's own. A scan reads each of them once for each index.
 */
export const heldBlobs: Collection = new (class extends Collection {
  [listingIn](blobSet: BlobSet): Promise<Listing> {
    return blobSet.blobs();
  }
})();

/**
 * The blob that a row links to under the field it is joined at, whatever its bytes are.
 * `rowsJoinedAt` gives it to an index that reads it, and a scan of such an index throws.
 */
export const linkedBlob: Collection = new (class extends Collection {
  [listingIn](): Promise<Listing> {
    return Promise.reject(
      new Error("an index that reads linkedBlob is what rows are joined to, and a scan gives it no blob"),
    );
  }
})();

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
  const part: Part<ValueMap> = {
    collection: rows,
    async *rowsOf(blob) {
      const row = await blob.objectOf(schema);
      if (row === undefined) return;
      for (const link of linksOf(await blob.blobAt(row.data[field].link)))
        yield { ...row.data, [field]: new LinkValue(link) };
    },
  };
  // A schema says that a field holds a link, and not what the link leads to, so the rows given are
  // of the schema of the rows read.
  return new UniformCollection<ValueMap>(new Derivation(schema, [part]));
}

/** `rows` gives rows of `schema`, and each is a row of what is derived, with the link it has there. */
export function derivationOfRows<F extends ValueMap>(rows: Collection, schema: Schema<F>): Derivation<F> {
  const part: Part<F> = {
    collection: rows,
    async *rowsOf(blob) {
      const row = await blob.objectOf(schema);
      if (row !== undefined) yield row.data;
    },
  };
  return new Derivation(schema, [part]);
}

class BlobsLinkedAt<N extends string> extends Collection {
  readonly #derivation: Derivation<LinkedRow<N>>;
  readonly #field: N;

  constructor(derivation: Derivation<LinkedRow<N>>, field: N) {
    super();
    this.#derivation = derivation;
    this.#field = field;
  }

  async [listingIn](blobSet: BlobSet): Promise<Listing> {
    return (await blobSet.rowsOf(this.#derivation)).linksAt(this.#field);
  }
}

function derivationOfUnion<F extends ValueMap>(
  first: UniformCollection<F>,
  others: readonly UniformCollection<F>[],
): Derivation<F> {
  const { schema } = derivationOf(first);
  // The compiler takes two schemas whose fields fit each other as one, and the rows of every part
  // are encoded to the schema of the first.
  if (others.some((other) => derivationOf(other).schema.link !== schema.link))
    throw new Error("the collections in a union hold rows of one schema, and one of these holds rows of another");
  return new Derivation(
    schema,
    [first, ...others].flatMap((rows) => derivationOf(rows).parts),
  );
}

/**
 * A collection whose members are objects of one schema, its rows. They are the set that what it
 * reads gives, so going through all of that and adding each as it is written come to the same rows,
 * whatever the order and however often one is added.
 */
export class UniformCollection<F extends ValueMap> extends Collection {
  readonly #derivation: Derivation<F>;
  readonly #linkedBlobsByField = new Map<string, Collection>();

  static {
    derivationOf = (rows) => rows.#derivation;
  }

  constructor(derivation: Derivation<F>) {
    super();
    this.#derivation = derivation;
  }

  [listingIn](blobSet: BlobSet): Promise<Listing> {
    return blobSet.rowsOf(this.#derivation);
  }

  get rowSchema(): Schema<F> {
    return this.#derivation.schema;
  }

  /**
   * - The blobs that the rows link to under `field`, each once however many rows link to it, and
   *   whatever its bytes are. Only the link is taken from a row: what reads these is given each
   *   blob as `heldBlobs` gives one, and what it fails on is the blob, and not the row.
   * - They are the store's own as far as the rows are: what a row that comes of a stranger's object
   *   links to is whatever the stranger named.
   */
  linksAt<N extends string>(this: UniformCollection<LinkedRow<N>>, field: N): Collection {
    // What reads the same links of the same rows reads one collection, so that in a union each blob is
    // read once for all of them.
    const kept = this.#linkedBlobsByField.get(field);
    if (kept !== undefined) return kept;
    const derivation = this.#derivation;
    requireLinkAt(derivation.schema, field);
    const linkedBlobs = new BlobsLinkedAt(derivation, field);
    this.#linkedBlobsByField.set(field, linkedBlobs);
    return linkedBlobs;
  }

  /**
   * The rows that hold `value` under `field`, each with the link it has here. What these rows
   * failed on is among the failures of the ones given.
   */
  rowsWhere<N extends keyof F & string>(field: N, value: ValueComparedWith<F[N]>): UniformCollection<F> {
    const { schema } = this.#derivation;
    return new UniformCollection(
      derivationOfRows(this.membersWhere(memberObjectOf(schema).field(field), value), schema),
    );
  }

  /**
   * - A row of each link written in the blob that a row links to under `field`: it holds that link
   *   under `field`, and what the row holds under every other field. So a row that links to a blob
   *   that is not an object gives none, and rows that hold the same under every field are one row.
   * - The link of the schema that the object is written to is among them, unless the object is
   *   written to itself.
   * - What these rows failed on is among the failures of the ones given.
   */
  rowsOfEachLinkFrom<N extends string>(
    this: UniformCollection<LinkedRow<N>>,
    field: N,
  ): UniformCollection<WithLinksToAnything<F>> {
    return rowsOfEachLinked(this, field, (linkedBlob) => linkedBlob.links) as UniformCollection<WithLinksToAnything<F>>;
  }

  /**
   * - A row of each blob in the closure of the blob that a row links to under `field`, that blob
   *   among them and whatever the bytes of each are: it holds the link of that blob under `field`,
   *   and what the row holds under every other field.
   * - What these rows failed on is among the failures of the ones given.
   */
  rowsOfEachInClosureAt<N extends string>(
    this: UniformCollection<LinkedRow<N>>,
    field: N,
  ): UniformCollection<WithLinksToAnything<F>> {
    return rowsOfEachLinked(this, field, (linkedBlob) => linkedBlob.closure.keys()) as UniformCollection<
      WithLinksToAnything<F>
    >;
  }

  /**
   * - A row of each row that `linked` gives of the blob that a row links to under `field`: it holds
   *   what both hold. So a row gives none where `linked` gives none of that blob.
   * - Each part of `linked` reads `linkedBlob` itself, which here is that blob. One that reads
   *   anything else is refused.
   * - The rows are of a schema with the fields of both and an empty title. A field that both have
   *   is refused.
   * - There is a part for each part of `linked`, so the rows and failures are those of a union of
   *   the joins to each.
   * - Where a part of `linked` fails on the blob, or gives a row that does not fit the schema of
   *   `linked`, the rows given fail on that blob, once for each row that links to it. What these
   *   rows failed on is among their failures as well.
   */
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
    if (linkedParts.some((linkedPart) => linkedPart.collection !== linkedBlob))
      throw new Error("rows are joined to those of an index that reads linkedBlob, and this one reads something else");
    const linkedSchema = linked.rowSchema;
    const parts = linkedParts.map(
      (linkedPart): Part<ValueMap> => ({
        collection: this,
        async *rowsOf(blob) {
          const row = await blob.objectOf(derivation.schema);
          if (row === undefined) return;
          const linkedBlob = await blob.blobAt(row.data[field].link);
          const linkedRows: ValueMap[] = [];
          try {
            // A row that does not fit the schema of `linked` is a failure on the blob linked to, so
            // it is found before it is put with the row that links to it.
            for await (const linkedRow of linkedPart.rowsOf(linkedBlob))
              linkedRows.push(encodeObject(linkedSchema, linkedRow).data);
          } catch (error) {
            throw new LinkedBlobError({ item: linkedBlob.link, error });
          }
          for (const linkedRow of linkedRows) yield { ...row.data, ...linkedRow };
        },
      }),
    );
    const schema = encodeSchema({ title: "", fields: { ...document.fields, ...linkedFields } });
    return new UniformCollection<ValueMap>(new Derivation(schema, parts)) as UniformCollection<F & G>;
  }

  union(...others: readonly UniformCollection<F>[]): UniformCollection<F> {
    return new UniformCollection(derivationOfUnion(this, others));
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

  override union(...others: readonly Index<F>[]): Index<F>;
  override union(...others: readonly UniformCollection<F>[]): UniformCollection<F>;
  override union(...others: readonly UniformCollection<F>[]): UniformCollection<F> {
    const derivation = derivationOfUnion(this, others);
    return others.every((other) => other instanceof Index) ? new Index(derivation) : new UniformCollection(derivation);
  }
}

/**
 * - `reader` gives the blobs of the closure of what is read, and none for any other link.
 * - The rows are to depend on that closure alone, as those of what was read before are kept. What
 *   depends on what else is written, such as whether something replaced an object, is worked out
 *   from the rows when they are read.
 */
export function indexOver<F extends ValueMap>(
  collection: Collection,
  schema: Schema<F>,
  rows: (blob: HeldBlob, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Index<F> {
  const part: Part<F> = {
    collection,
    async *rowsOf({ link, bytes, reader }) {
      yield* rows({ link, bytes }, reader);
    },
  };
  return new Index(new Derivation(schema, [part]));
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

/**
 * The Records among the blobs read. A row is encoded to the same bytes as the Record it comes of,
 * so the rows are those Records, and what reads the records of a store reads this index.
 */
export const heldRecords: Index<RecordData> = heldObjectsOf(recordSchema).rowsTaking(recordSchema, {
  object: memberObjectOf(recordSchema).field("object"),
});

/**
 * The statements the store recorded. One of the same schema that only came to the store, as in a
 * bundle, is not one of these.
 */
export const recordedStatements: Collection = heldRecords.linksAt("object");
