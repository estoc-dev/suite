import { DecodedObject, tryDecodeObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { blobAt, type Reader, readBlob } from "./reader.ts";

export let readerOfObject: (object: TaggedObject) => Reader;

/**
 * - why: a blob reached by one path may link to what only another path gives, and a link names the same bytes
 *   whatever gives them, so an object reads all of its closure from one reader.
 * - why: not exported from this package, as it reads any blob that the readers of its objects give, in the
 *   closure of those objects or not.
 */
export class HeldBlobs implements Reader {
  readonly #blobs: ReadonlyMap<Link<unknown>, Blob>;
  readonly #readers: readonly Reader[];

  constructor(blobs: Iterable<Blob>, readers: Iterable<Reader> = []) {
    const heldBlobs = Array.from(blobs);
    this.#blobs = new Map(heldBlobs.map((blob) => [blob.link, blob]));
    this.#readers = [
      ...heldBlobs.flatMap((blob) => (blob instanceof TaggedObject ? [readerOfObject(blob)] : [])),
      ...readers,
    ];
  }

  hasInHand(link: Link<unknown>): boolean {
    return this.#blobs.has(link) || this.#readers.some((reader) => reader.hasInHand?.(link) ?? false);
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    const heldBlob = this.#blobs.get(link);
    if (heldBlob !== undefined) return heldBlob;
    for (const reader of this.#readers) {
      const blob = await blobAt(reader, link);
      if (blob !== undefined) return blob;
    }
    return undefined;
  }
}

export class TaggedObject extends DecodedObject {
  declare readonly link: Link<TaggedObject>;
  readonly #linkedBlobs: Reader;

  constructor(source: Blob, linkedBlobs: Reader) {
    super(source);
    this.#linkedBlobs = linkedBlobs;
  }

  async readLinkedBlob(link: Link<unknown>): Promise<Blob> {
    if (!this.links.includes(link)) throw new Error(`${this.link} does not link to ${link}`);
    return readTaggedBlob(this.#linkedBlobs, link);
  }

  hasInHand(link: Link<unknown>): boolean {
    return this.#linkedBlobs.hasInHand?.(link) ?? false;
  }

  static {
    readerOfObject = (object) => object.#linkedBlobs;
  }
}

export async function readTaggedBlob(reader: Reader, link: Link<unknown>): Promise<Blob> {
  const blob = await readBlob(reader, link);
  const object = tryDecodeObject(blob);
  return object === undefined ? blob : new TaggedObject(object, reader);
}

/**
 * why: refused, as an object made of the bytes and an empty reader would hide that whoever gave them left out what
 * reads the blobs they link to.
 */
export const refusalOfObjectBytes = (blob: Blob): Error =>
  new Error(`${blob.link} is an object, and is given as bytes with nothing that reads what it links to`);
