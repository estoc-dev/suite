import type { EncodedObject, Link, Reader, ValueMap } from "@estoc/object";
import { closureIn } from "./batch.ts";
import { BlobWithClosure } from "./blob-with-closure.ts";
import { type Derivation, derivationOf, heldRecords, type Listing } from "./collection.ts";
import { DerivedObjects } from "./derived-objects.ts";
import type { KeptSteps } from "./kept-steps.ts";

/** In the order their Records come among the blobs of `blobSet`. */
export async function recordedStatementsIn(blobSet: BlobSet): Promise<readonly Link<EncodedObject>[]> {
  return (await blobSet.rowsOf(derivationOf(heldRecords))).linksAt("object").links;
}

export interface BlobSet {
  readonly blobCount: number;
  blobs(): Promise<Listing>;
  /**
   * `link` is one that `listing` gives. The closure is read before any mapping is given the blob:
   * the bytes that `listing` holds are taken from it, and the others from the blobs of the set,
   * whatever else the store holds. It throws where neither gives a blob of the closure.
   */
  blobAt(link: Link<unknown>, listing: Listing): Promise<BlobWithClosure>;
  rowsOf<F extends ValueMap>(derivation: Derivation<F>): Promise<DerivedObjects<F>>;
}

/**
 * Blobs that stay as they are: those a store held at one listing, whatever is written to it
 * afterwards, or the members of a collection object with their closures.
 */
export interface Source {
  readonly blobCount: number;
  read<T>(use: (blobSet: BlobSet) => Promise<T>): Promise<T>;
}

class ListedLinks implements Listing {
  readonly links: readonly Link<unknown>[];

  constructor(links: readonly Link<unknown>[] = []) {
    this.links = links;
  }

  bytesOf(): undefined {
    return undefined;
  }
}

/** `sourceBlobs` gives the blobs of the source, and none for any other link. */
function blobWithClosureIn(sourceBlobs: Reader, link: Link<unknown>, listing: Listing): Promise<BlobWithClosure> {
  const closureReader: Reader = {
    get: async (blobLink) => {
      const bytes = listing.bytesOf(blobLink) ?? (await sourceBlobs.get(blobLink));
      if (bytes === undefined)
        throw new Error(`${link} is read of a source that gives no blob for ${blobLink} of its closure`);
      return bytes;
    },
  };
  return BlobWithClosure.readFrom(closureReader, link);
}

function blobSetOver(blobs: ListedLinks, sourceBlobs: Reader, keptSteps: KeptSteps): BlobSet {
  const blobSet: BlobSet = {
    blobCount: blobs.links.length,
    blobs: async () => blobs,
    blobAt: (link, listing) => blobWithClosureIn(sourceBlobs, link, listing),
    rowsOf: (derivation) => DerivedObjects.readFrom(blobSet, derivation, keptSteps),
  };
  return blobSet;
}

/**
 * The sources that the rows of one store are read of. What a mapping gave of a blob in a reading of
 * one is kept for the readings of them all.
 */
export class KeptRows {
  readonly #reader: Reader;
  readonly #blobsFrom: (start: number) => AsyncIterable<Link<unknown>>;
  #lastTurn: Promise<void> = Promise.resolve();
  /** In the order the store lists them, which is that of each one's first write. */
  readonly #listedLinks: Link<unknown>[] = [];
  readonly #keptSteps: KeptSteps;

  constructor(reader: Reader, blobsFrom: (start: number) => AsyncIterable<Link<unknown>>, keptSteps: KeptSteps) {
    this.#reader = reader;
    this.#blobsFrom = blobsFrom;
    this.#keptSteps = keptSteps;
  }

  /**
   * - The store as it is at this listing: what is written to it afterwards is no part of it. A step
   *   whose outcome is kept reads no blob, so no reading checks that the closure of each blob listed
   *   is listed before it: the store keeps that by writing a closure before the blob it is of.
   * - One reading of it goes at a time, so of those that overlap one takes each step and the others
   *   find its outcome kept. What an index reads therefore waits without end if it reads the rows of
   *   the same store.
   */
  source(): Promise<Source> {
    return this.#inTurn(async () => {
      for await (const link of this.#blobsFrom(this.#listedLinks.length)) this.#listedLinks.push(link);
      const blobCount = this.#listedLinks.length;
      return { blobCount, read: (use) => this.#inTurn(() => use(this.#blobSetOfFirst(blobCount))) };
    });
  }

  /**
   * `members` lists each of them once, and the store holds their closures. Each reading reads the
   * closures anew, so one that follows a failure of the store to read is not given that failure.
   */
  sourceOfMembers(members: readonly Link<unknown>[]): Source {
    return {
      blobCount: members.length,
      read: async (use) => {
        const closures = await closuresIn(this.#reader, members);
        return use(blobSetOver(new ListedLinks(members), { get: (link) => closures.get(link) }, this.#keptSteps));
      },
    };
  }

  #inTurn<T>(take: () => Promise<T>): Promise<T> {
    const turn = this.#lastTurn.then(take);
    // Only that the turn is done is kept, so what it gave goes when whoever asked for it lets go.
    this.#lastTurn = turn.then(
      () => {},
      () => {},
    );
    return turn;
  }

  #blobSetOfFirst(blobCount: number): BlobSet {
    const blobs = new ListedLinks(this.#listedLinks.slice(0, blobCount));
    const listedLinks = new Set(blobs.links);
    // A blob written since the listing is held by the store, and is not one that this reading is over.
    const listedBlobs: Reader = { get: async (link) => (listedLinks.has(link) ? this.#reader.get(link) : undefined) };
    return blobSetOver(blobs, listedBlobs, this.#keptSteps);
  }
}

async function closuresIn(
  reader: Reader,
  links: readonly Link<unknown>[],
): Promise<ReadonlyMap<Link<unknown>, Uint8Array>> {
  const blobs = new Map<Link<unknown>, Uint8Array>();
  for (const link of links) for (const [blobLink, bytes] of await closureIn(reader, link)) blobs.set(blobLink, bytes);
  return blobs;
}
