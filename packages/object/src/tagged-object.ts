import { DecodedObject, tryDecodeObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, blobAt, GivenBlobs, joinedReader, type Reader, readBlob } from "./reader.ts";

export let readerOfObject: (object: TaggedObject) => Reader;

/**
 * - why: a blob reached by one path may link to what only another path gives, and a link names the same bytes
 *   whatever gives them, so an object reads all of its closure from one reader.
 * - why: not exported from this package, as it reads any blob that the readers of its objects give, in the
 *   closure of those objects or not.
 */
export function heldBlobsReader(blobs: readonly Blob[], readers: Iterable<Reader> = []): Reader {
  return joinedReader(
    new GivenBlobs(blobs),
    ...blobs.flatMap((blob) => (blob instanceof TaggedObject ? [readerOfObject(blob)] : [])),
    ...readers,
  );
}

export class AbsentLinkedBlob extends AbsentBlob {
  readonly linkingObject: Link<TaggedObject>;

  constructor(linkingObject: Link<TaggedObject>, link: Link<unknown>) {
    super(link);
    this.linkingObject = linkingObject;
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
    const blob = await blobAt(this.#linkedBlobs, link);
    if (blob === undefined) throw new AbsentLinkedBlob(this.link, link);
    return taggedBlob(blob, this.#linkedBlobs);
  }

  static {
    readerOfObject = (object) => object.#linkedBlobs;
  }
}

function taggedBlob(blob: Blob, reader: Reader): Blob {
  const object = tryDecodeObject(blob);
  return object === undefined ? blob : new TaggedObject(object, reader);
}

export async function readTaggedBlob(reader: Reader, link: Link<unknown>): Promise<Blob> {
  return taggedBlob(await readBlob(reader, link), reader);
}

/**
 * why: refused, as an object made of the bytes and an empty reader would hide that whoever gave them left out what
 * reads the blobs they link to.
 */
export const refusalOfObjectBytes = (blob: Blob): Error =>
  new Error(`${blob.link} is an object, and is given as bytes with nothing that reads what it links to`);
