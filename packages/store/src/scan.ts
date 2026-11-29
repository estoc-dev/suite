import type { EncodedObject, Link, Reader, ValueMap } from "@estoc/object";
import { closureIn } from "./batch.ts";
import { BlobWithClosure } from "./blob-with-closure.ts";
import { type Derivation, derivationOf, heldRecords, type Listing } from "./collection.ts";
import { DerivedObjects } from "./derived-objects.ts";

/** In the order their Records come among the blobs of `blobSet`. */
export async function recordedStatementsIn(blobSet: BlobSet): Promise<readonly Link<EncodedObject>[]> {
  return (await blobSet.rowsOf(derivationOf(heldRecords))).linksAt("object").links;
}

export interface BlobSet {
  readonly blobCount: number;
  blobs(): Promise<Listing>;
  /**
   * `link` is one that `listing` gives. The closure is read before any part is given the blob:
   * the bytes that `listing` holds are taken from it, and the others from the blobs that the scan
   * is over, whatever else the store holds. It throws where neither gives a blob of the closure.
   */
  blobAt(link: Link<unknown>, listing: Listing): Promise<BlobWithClosure>;
  /**
   * In the order they were first derived: an index that reads them reads only the ones after those
   * it read before.
   */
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

/** `scannedBlobs` gives the blobs that the scan is over, and none for any other link. */
function blobWithClosureIn(scannedBlobs: Reader, link: Link<unknown>, listing: Listing): Promise<BlobWithClosure> {
  const closureReader: Reader = {
    get: async (blobLink) => {
      const bytes = listing.bytesOf(blobLink) ?? (await scannedBlobs.get(blobLink));
      if (bytes === undefined)
        throw new Error(`a scan reads ${link}, and what it is over gives no blob for ${blobLink} of its closure`);
      return bytes;
    },
  };
  return BlobWithClosure.readFrom(closureReader, link);
}

interface KeptObjects {
  get(derivation: object): unknown;
  set(derivation: object, objects: unknown): unknown;
}

/**
 * `keptObjects` holds, under what a uniform collection is made of, the rows it gave of blobs that
 * `blobs` starts with, and none of any other.
 */
function blobSetOver(blobs: ListedLinks, scannedBlobs: Reader, keptObjects: KeptObjects): BlobSet {
  const blobSet: BlobSet = {
    blobCount: blobs.links.length,
    blobs: async () => blobs,
    blobAt: (link, listing) => blobWithClosureIn(scannedBlobs, link, listing),
    rowsOf: async <F extends ValueMap>(derivation: Derivation<F>) => {
      const kept = keptObjects.get(derivation) as DerivedObjects<F> | undefined;
      const objects = await (kept ?? new DerivedObjects(derivation)).adding(blobSet);
      keptObjects.set(derivation, objects);
      return objects;
    },
  };
  return blobSet;
}

/**
 * - The rows of what is read depend on it and its closure alone, and a store only grows, so the
 *   rows of what was read before still hold.
 * - The rows are kept for as long as the uniform collection is, so a program makes each once and
 *   keeps it.
 * - The rows kept are of the store as it was at the latest listing read of. A reading of it as it
 *   was at an earlier one works its rows out anew and keeps none: a row kept does not say which
 *   blobs it came of, so those of an earlier listing are not picked out of the ones kept.
 * - One reading goes at a time. What an index reads therefore waits without end if it reads the
 *   rows of the same store.
 */
export class KeptRows {
  readonly #reader: Reader;
  readonly #blobsFrom: (start: number) => AsyncIterable<Link<unknown>>;
  #lastTurn: Promise<void> = Promise.resolve();
  /** In the order the store lists them, which is that of each one's first write. */
  readonly #listedLinks: Link<unknown>[] = [];
  /** The first of the links listed, as many as the store held at the latest listing read of. */
  #keptBlobs = new ListedLinks();
  readonly #objectsByDerivation = new WeakMap<object, unknown>();

  constructor(reader: Reader, blobsFrom: (start: number) => AsyncIterable<Link<unknown>>) {
    this.#reader = reader;
    this.#blobsFrom = blobsFrom;
  }

  /** The store as it is at this listing: what is written to it afterwards is no part of it. */
  source(): Promise<Source> {
    return this.#inTurn(async () => {
      for await (const link of this.#blobsFrom(this.#listedLinks.length)) this.#listedLinks.push(link);
      const blobCount = this.#listedLinks.length;
      return { blobCount, read: (use) => this.#inTurn(() => use(this.#blobSetOfFirst(blobCount))) };
    });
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
    const isBeforeKept = blobCount < this.#keptBlobs.links.length;
    if (blobCount > this.#keptBlobs.links.length)
      this.#keptBlobs = new ListedLinks(this.#listedLinks.slice(0, blobCount));
    const blobs = isBeforeKept ? new ListedLinks(this.#listedLinks.slice(0, blobCount)) : this.#keptBlobs;
    const listedLinks = new Set(blobs.links);
    // A blob written since the listing is held by the store, and is not one that this reading is over.
    const listedBlobs: Reader = { get: async (link) => (listedLinks.has(link) ? this.#reader.get(link) : undefined) };
    return blobSetOver(blobs, listedBlobs, isBeforeKept ? new Map() : this.#objectsByDerivation);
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

/**
 * Over `members` and their closures, which `reader` holds. `members` lists each of them once, and
 * they alone are the blobs that the set lists.
 */
export async function blobSetOf(members: readonly Link<unknown>[], reader: Reader): Promise<BlobSet> {
  const closures = await closuresIn(reader, members);
  return blobSetOver(new ListedLinks(members), { get: (link) => closures.get(link) }, new Map());
}
