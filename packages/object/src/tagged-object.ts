import { DecodedObject, tryDecodeObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, type BlobsInHand, blobAt, blobInHandAt, type Reader } from "./reader.ts";

export let linkedBlobsOfObject: (object: TaggedObject) => LinkedBlobs;

/**
 * - why: a blob reached by one path may link to what only another path gives, and a link names the same bytes
 *   whatever gives them, so an object reads all of its closure from one `LinkedBlobs`.
 * - why: not exported from this package, as it reads any blob that it is given or its readers give, in the
 *   closure of an object or not.
 */
export class LinkedBlobs {
  readonly #inHand: ReadonlySet<BlobsInHand>;
  readonly #readers: ReadonlySet<Reader>;

  constructor(inHand: Iterable<BlobsInHand>, readers: Iterable<Reader>) {
    this.#inHand = new Set(inHand);
    this.#readers = new Set(readers);
  }

  static holding(blob: Blob): LinkedBlobs {
    const held = new LinkedBlobs([new Map([[blob.link, blob]])], []);
    return blob instanceof TaggedObject ? LinkedBlobs.joined([held, linkedBlobsOfObject(blob)]) : held;
  }

  static joined(parts: readonly LinkedBlobs[]): LinkedBlobs {
    return new LinkedBlobs(
      parts.flatMap((part) => [...part.#inHand]),
      parts.flatMap((part) => [...part.#readers]),
    );
  }

  async read(link: Link<unknown>): Promise<Blob> {
    const blob = this.#blobInHandAt(link) ?? (await this.#blobReadAt(link));
    if (blob === undefined) throw new AbsentBlob(link);
    const object = tryDecodeObject(blob);
    return object === undefined ? blob : new TaggedObject(object, this);
  }

  #blobInHandAt(link: Link<unknown>): Blob | undefined {
    for (const inHand of this.#inHand) {
      const blob = blobInHandAt(inHand, link);
      if (blob !== undefined) return blob;
    }
    return undefined;
  }

  async #blobReadAt(link: Link<unknown>): Promise<Blob | undefined> {
    for (const reader of this.#readers) {
      const blob = await blobAt(reader, link);
      if (blob !== undefined) return blob;
    }
    return undefined;
  }
}

export class TaggedObject extends DecodedObject {
  declare readonly link: Link<TaggedObject>;
  readonly #linkedBlobs: LinkedBlobs;

  constructor(source: Blob, linkedBlobs: LinkedBlobs);
  constructor(source: Blob, inHand: BlobsInHand, ...readers: readonly Reader[]);
  constructor(source: Blob, linkedBlobs: LinkedBlobs | BlobsInHand, ...readers: readonly Reader[]) {
    super(source);
    this.#linkedBlobs = linkedBlobs instanceof LinkedBlobs ? linkedBlobs : new LinkedBlobs([linkedBlobs], readers);
  }

  async readLinkedBlob(link: Link<unknown>): Promise<Blob> {
    if (!this.links.includes(link)) throw new Error(`${this.link} does not link to ${link}`);
    return this.#linkedBlobs.read(link);
  }

  static {
    linkedBlobsOfObject = (object) => object.#linkedBlobs;
  }
}

/**
 * why: refused, as an object made of the bytes with nothing in hand and no reader would hide that whoever gave them
 * left out what reads the blobs they link to.
 */
export const refusalOfObjectBytes = (blob: Blob): Error =>
  new Error(`${blob.link} is an object, and is given as bytes with nothing that reads what it links to`);
