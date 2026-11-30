import { type EncodedObject, type Link, type LinkValue, linkOf, type ValueMap } from "@estoc/object";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import type { Derivation, Listing } from "./collection.ts";
import { type KeptSteps, stepOutcomeOf } from "./kept-steps.ts";
import { failureOf, failureSchema, type StepResult, successOf, successSchema } from "./result.ts";
import type { BlobSet } from "./source.ts";

class LinkedBlobs<T> implements Listing<T> {
  readonly links: readonly Link<T>[];
  readonly #rows: Listing;

  constructor(links: readonly Link<T>[], rows: Listing) {
    this.links = links;
    this.#rows = rows;
  }

  bytesOf(link: Link<unknown>): Uint8Array | undefined {
    return this.#rows.bytesOf(link);
  }
}

const resultSchemaBlobs = [...successSchema.blobs, ...failureSchema.blobs];

class StepResults implements Listing {
  readonly links: readonly Link<unknown>[];
  readonly #resultsByLink: ReadonlyMap<Link<unknown>, StepResult>;
  readonly #rows: Listing;

  constructor(resultsByLink: ReadonlyMap<Link<unknown>, StepResult>, rows: Listing) {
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

/** The rows that a uniform collection gave of the blobs of one source, which are its members there. */
export class DerivedObjects<F extends ValueMap> implements Listing {
  /** In the order of the members that gave them. */
  readonly objects: readonly EncodedObject<F>[];
  readonly links: readonly Link<unknown>[];
  /** What each step gave, in the order of the members read. */
  readonly results: Listing;
  readonly #derivation: Derivation<F>;
  readonly #objectsByLink: ReadonlyMap<Link<unknown>, EncodedObject<F>>;
  readonly #listings: readonly Listing[];

  private constructor(
    derivation: Derivation<F>,
    objectsByLink: ReadonlyMap<Link<unknown>, EncodedObject<F>>,
    listings: readonly Listing[],
    resultsByLink: ReadonlyMap<Link<unknown>, StepResult>,
  ) {
    this.#derivation = derivation;
    this.objects = [...objectsByLink.values()];
    this.links = [...objectsByLink.keys()];
    this.#objectsByLink = objectsByLink;
    this.#listings = listings;
    this.results = new StepResults(resultsByLink, this);
  }

  static async readFrom<F extends ValueMap>(
    blobSet: BlobSet,
    derivation: Derivation<F>,
    keptSteps: KeptSteps,
  ): Promise<DerivedObjects<F>> {
    const objectsByLink = new Map<Link<unknown>, EncodedObject<F>>();
    const resultsByLink = new Map<Link<unknown>, StepResult>();
    const listings: Listing[] = [];
    for (const [collection, parts] of derivation.partsByCollection) {
      const listing = await collection.listingIn(blobSet);
      listings.push(listing);
      for (const link of listing.links) {
        let blob: BlobWithClosure | undefined;
        for (const { mapping } of parts) {
          let outcome = await keptSteps.outcomeOf(mapping, link, derivation.schema);
          if (outcome === undefined) {
            // What the source fails to give is thrown here and is the outcome of no step.
            blob ??= await blobSet.blobAt(link, listing);
            outcome = await stepOutcomeOf(mapping, blob);
            await keptSteps.keep(mapping, link, outcome);
          }
          if ("error" in outcome) {
            const failure = failureOf(link, outcome.error);
            resultsByLink.set(failure.link, failure);
            continue;
          }
          for (const object of outcome.rows) {
            if (!objectsByLink.has(object.link)) objectsByLink.set(object.link, object);
            const success = successOf(link, object.link);
            resultsByLink.set(success.link, success);
          }
        }
      }
    }
    return new DerivedObjects(derivation, objectsByLink, listings, resultsByLink);
  }

  /** In the order the rows first link to them. */
  linksAt<N extends string, T>(this: DerivedObjects<Readonly<Record<N, LinkValue<T>>>>, field: N): Listing<T> {
    const links = new Set(this.objects.map(({ data }) => data[field].link));
    return new LinkedBlobs([...links], this);
  }

  bytesOf(link: Link<unknown>): Uint8Array | undefined {
    const object = this.#objectsByLink.get(link);
    if (object !== undefined) return object.bytes;
    const schemaBlob = this.#derivation.schema.blobs.find((bytes) => linkOf(bytes) === link);
    if (schemaBlob !== undefined) return schemaBlob;
    for (const listing of this.#listings) {
      const bytes = listing.bytesOf(link);
      if (bytes !== undefined) return bytes;
    }
    return undefined;
  }
}
