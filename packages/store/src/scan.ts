import type { EncodedObject, Link, Reader, ValueMap } from "@estoc/object";
import { closureIn } from "./batch.ts";
import { BlobWithClosure } from "./blob-with-closure.ts";
import { type Derivation, derivationOf, heldRecords, type ItemFailure, type Listing } from "./collection.ts";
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

class ListedLinks implements Listing {
  readonly links: readonly Link<unknown>[];
  readonly failures: readonly ItemFailure[] = [];

  constructor(links: readonly Link<unknown>[] = []) {
    this.links = links;
  }

  /** `links` gives none of these. */
  async adding(links: AsyncIterable<Link<unknown>>): Promise<ListedLinks> {
    const addedLinks: Link<unknown>[] = [];
    for await (const link of links) addedLinks.push(link);
    return addedLinks.length === 0 ? this : new ListedLinks([...this.links, ...addedLinks]);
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

/**
 * - The rows of what is read depend on it and its closure alone, and a store only grows, so the
 *   rows of what was read before still hold.
 * - The rows are kept for as long as the index is, so a program makes each index once and keeps it.
 * - One reading goes at a time and lists the blobs once, so all that it gives comes of the blobs
 *   held at that listing. What an index reads therefore waits without end if it reads the rows of
 *   the same store.
 */
export class KeptRows {
  readonly #reader: Reader;
  readonly #blobsFrom: (start: number) => AsyncIterable<Link<unknown>>;
  #lastRead: Promise<void> = Promise.resolve();
  #blobs = new ListedLinks();
  readonly #objectsByDerivation = new WeakMap<object, unknown>();

  constructor(reader: Reader, blobsFrom: (start: number) => AsyncIterable<Link<unknown>>) {
    this.#reader = reader;
    this.#blobsFrom = blobsFrom;
  }

  read<T>(use: (blobSet: BlobSet) => Promise<T>): Promise<T> {
    const reading = this.#lastRead.then(async () => {
      this.#blobs = await this.#blobs.adding(this.#blobsFrom(this.#blobs.links.length));
      return use(this.#blobSetOf(this.#blobs));
    });
    // Only that the reading is done is kept, so what it gave goes when whoever asked for it lets go.
    this.#lastRead = reading.then(
      () => {},
      () => {},
    );
    return reading;
  }

  #blobSetOf(blobs: ListedLinks): BlobSet {
    const listedLinks = new Set(blobs.links);
    // A blob written since the listing is held by the store, and is not one that this reading is over.
    const listedBlobs: Reader = { get: async (link) => (listedLinks.has(link) ? this.#reader.get(link) : undefined) };
    const blobSet: BlobSet = {
      blobCount: blobs.links.length,
      blobs: async () => blobs,
      blobAt: (link, listing) => blobWithClosureIn(listedBlobs, link, listing),
      rowsOf: async <F extends ValueMap>(derivation: Derivation<F>) => {
        // What is kept under what an index is made of are rows of it.
        const kept = this.#objectsByDerivation.get(derivation) as DerivedObjects<F> | undefined;
        const objects = await (kept ?? new DerivedObjects(derivation)).adding(blobSet);
        this.#objectsByDerivation.set(derivation, objects);
        return objects;
      },
    };
    return blobSet;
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
export function blobSetOf(members: readonly Link<unknown>[], reader: Reader): BlobSet {
  const blobs = new ListedLinks(members);
  const objectsByDerivation = new Map<object, Promise<unknown>>();
  let closures: Promise<ReadonlyMap<Link<unknown>, Uint8Array>> | undefined;
  const memberClosures: Reader = {
    get: async (link) => {
      closures ??= closuresIn(reader, members);
      return (await closures).get(link);
    },
  };
  const blobSet: BlobSet = {
    blobCount: members.length,
    blobs: async () => blobs,
    blobAt: (link, listing) => blobWithClosureIn(memberClosures, link, listing),
    rowsOf: <F extends ValueMap>(derivation: Derivation<F>) => {
      // What is worked out under what an index is made of are rows of it.
      let objects = objectsByDerivation.get(derivation) as Promise<DerivedObjects<F>> | undefined;
      if (objects === undefined) {
        objects = new DerivedObjects(derivation).adding(blobSet);
        objectsByDerivation.set(derivation, objects);
      }
      return objects;
    },
  };
  return blobSet;
}
