import { DecodedObject, decodedObjectOf } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { blobAt, type Reader, readBlob } from "./reader.ts";

/** why: not exported from this package, so that what an object links to is read of the object, by a link it holds. */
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

  /**
   * must: `linkedBlobs` gives each blob of the closure of the object. One that it does not give is found
   * missing where it is read, and not here.
   */
  constructor(source: Blob, linkedBlobs: Reader) {
    super(source);
    this.#linkedBlobs = linkedBlobs;
  }

  async readLinkedBlob(link: Link<unknown>): Promise<Blob> {
    if (!this.links.includes(link)) throw new Error(`${this.link} does not link to ${link}`);
    const blob = await readBlob(this.#linkedBlobs, link);
    const object = decodedObjectOf(blob);
    return object === undefined ? blob : new TaggedObject(object, this.#linkedBlobs);
  }

  static {
    readerOfObject = (object) => object.#linkedBlobs;
  }
}

/**
 * why: an object that is read comes as a `TaggedObject`, so bytes that are an object and come as another blob
 * were read of nothing that gives what they link to, and what takes an object or a link to one refuses them.
 */
export const refusalOfObjectBytes = (blob: Blob): Error =>
  new Error(`${blob.link} is an object, and is given as bytes with nothing that reads what it links to`);
