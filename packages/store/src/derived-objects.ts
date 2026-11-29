import {
  type EncodedObject,
  encodeObject,
  type Link,
  type LinkValue,
  linkOf,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import { type Collection, type Derivation, Listing, listingIn } from "./collection.ts";
import { failureOf, failureSchema, type StepResult, successOf, successSchema } from "./result.ts";
import type { BlobSet } from "./scan.ts";

class LinkedBlobs<T> extends Listing<T> {
  readonly links: readonly Link<T>[];
  readonly #rows: Listing;

  constructor(links: readonly Link<T>[], rows: Listing) {
    super();
    this.links = links;
    this.#rows = rows;
  }

  bytesOf(link: Link<unknown>): Uint8Array | undefined {
    return this.#rows.bytesOf(link);
  }
}

const resultSchemaBlobs = [...successSchema.blobs, ...failureSchema.blobs];

class StepResults extends Listing {
  readonly links: readonly Link<unknown>[];
  readonly #resultsByLink: ReadonlyMap<Link<unknown>, StepResult>;
  readonly #rows: Listing;

  constructor(resultsByLink: ReadonlyMap<Link<unknown>, StepResult>, rows: Listing) {
    super();
    this.links = [...resultsByLink.keys()];
    this.#resultsByLink = resultsByLink;
    this.#rows = rows;
  }

  bytesOf(link: Link<unknown>): Uint8Array | undefined {
    return (
      this.#resultsByLink.get(link)?.bytes ??
      resultSchemaBlobs.find((bytes) => linkOf(bytes) === link) ??
      this.#rows.bytesOf(link)
    );
  }
}

/** The rows that a uniform collection gave of the blobs of one scan, which are its members there. */
export class DerivedObjects<F extends ValueMap> extends Listing {
  /** What comes of adding to these starts with them, in this order. */
  readonly objects: readonly EncodedObject<F>[];
  readonly links: readonly Link<unknown>[];
  /**
   * What each step gave, in the order the steps were taken, so what comes of adding to these rows
   * lists these first. It is the same listing for these rows each time.
   */
  readonly results: Listing;
  readonly blobCount: number;
  readonly #derivation: Derivation<F>;
  readonly #objectsByLink: ReadonlyMap<Link<unknown>, EncodedObject<F>>;
  readonly #listings: ReadonlyMap<Collection, Listing>;
  readonly #resultsByLink: ReadonlyMap<Link<unknown>, StepResult>;
  readonly #linksByField = new Map<string, Listing>();

  constructor(
    derivation: Derivation<F>,
    objectsByLink: ReadonlyMap<Link<unknown>, EncodedObject<F>> = new Map(),
    listings: ReadonlyMap<Collection, Listing> = new Map(),
    resultsByLink: ReadonlyMap<Link<unknown>, StepResult> = new Map(),
    blobCount = 0,
  ) {
    super();
    this.#derivation = derivation;
    this.objects = [...objectsByLink.values()];
    this.links = [...objectsByLink.keys()];
    this.#objectsByLink = objectsByLink;
    this.#listings = listings;
    this.#resultsByLink = resultsByLink;
    this.results = new StepResults(resultsByLink, this);
    this.blobCount = blobCount;
  }

  get rowSchema(): Schema<F> {
    return this.#derivation.schema;
  }

  /**
   * It gives these where nothing was listed since and `blobSet` counts as many blobs. What reads
   * written members alone has nothing more listed as a store grows, and its `blobCount` is still
   * that of the scan it is given in.
   */
  async adding(blobSet: BlobSet): Promise<DerivedObjects<F>> {
    const { schema, partsByCollection } = this.#derivation;
    const listings = new Map<Collection, Listing>();
    for (const collection of partsByCollection.keys()) listings.set(collection, await collection[listingIn](blobSet));
    const isAsListed = [...listings].every(([collection, listing]) => this.#listings.get(collection) === listing);
    if (isAsListed && blobSet.blobCount === this.blobCount) return this;
    const objectsByLink = new Map(this.#objectsByLink);
    const resultsByLink = new Map(this.#resultsByLink);
    for (const [collection, listing] of listings) {
      const collectionParts = partsByCollection.get(collection) ?? [];
      const readCount = this.#listings.get(collection)?.links.length ?? 0;
      for (const link of listing.links.slice(readCount)) {
        const blob = await blobSet.blobAt(link, listing);
        for (const part of collectionParts) {
          const partObjects: EncodedObject<F>[] = [];
          try {
            for await (const data of part.rowsOf(blob)) partObjects.push(encodeObject(schema, data));
          } catch (thrown) {
            const failure = failureOf(link, thrown);
            resultsByLink.set(failure.link, failure);
            continue;
          }
          for (const object of partObjects) {
            if (!objectsByLink.has(object.link)) objectsByLink.set(object.link, object);
            const success = successOf(link, object.link);
            resultsByLink.set(success.link, success);
          }
        }
      }
    }
    return new DerivedObjects(this.#derivation, objectsByLink, listings, resultsByLink, blobSet.blobCount);
  }

  /**
   * In the order the rows first link to them, so what comes of adding to these rows lists these
   * links first. The same listing is given for these rows each time, by which what reads it sees
   * that nothing was added.
   */
  linksAt<N extends string, T>(this: DerivedObjects<Readonly<Record<N, LinkValue<T>>>>, field: N): Listing<T> {
    // The listings kept are of these rows, each under the field its links are at.
    const kept = this.#linksByField.get(field) as Listing<T> | undefined;
    if (kept !== undefined) return kept;
    const links = new Set(this.objects.map(({ data }) => data[field].link));
    const listing = new LinkedBlobs([...links], this);
    this.#linksByField.set(field, listing);
    return listing;
  }

  bytesOf(link: Link<unknown>): Uint8Array | undefined {
    const object = this.#objectsByLink.get(link);
    if (object !== undefined) return object.bytes;
    const schemaBlob = this.#derivation.schema.blobs.find((bytes) => linkOf(bytes) === link);
    if (schemaBlob !== undefined) return schemaBlob;
    for (const listing of this.#listings.values()) {
      const bytes = listing.bytesOf(link);
      if (bytes !== undefined) return bytes;
    }
    return undefined;
  }
}
