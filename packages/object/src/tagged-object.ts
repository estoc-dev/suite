import { DecodedObject, tryDecodeObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, blobAt, noBlobs, type Reader } from "./reader.ts";

type BlobsByLink = ReadonlyMap<Link<unknown>, Blob>;

const noHeldBlobs: BlobsByLink = new Map();

export function blobsByLink(blobs: Iterable<Blob>): BlobsByLink {
  return new Map(Array.from(blobs, (blob) => [blob.link, blob]));
}

export let readerOfObject: (object: TaggedObject) => Reader;
export let heldBlobsOfObject: (object: TaggedObject) => BlobsByLink;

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
  readonly #heldBlobs: BlobsByLink;

  constructor(source: Blob, linkedBlobs: Reader = noBlobs, heldBlobs: BlobsByLink = noHeldBlobs) {
    super(source);
    this.#linkedBlobs = linkedBlobs;
    this.#heldBlobs = heldBlobs;
  }

  async readLinkedBlob(link: Link<unknown>, scope: Reader = noBlobs): Promise<Blob> {
    if (!this.links.includes(link)) throw new Error(`${this.link} does not link to ${link}`);
    const blob =
      this.#heldBlobs.get(link) ?? (await taggedBlobAt(this.#linkedBlobs, link)) ?? (await blobOfScope(scope, link));
    if (blob === undefined) throw new AbsentLinkedBlob(this.link, link);
    return blob;
  }

  static {
    readerOfObject = (object) => object.#linkedBlobs;
    heldBlobsOfObject = (object) => object.#heldBlobs;
  }
}

function taggedBlob(blob: Blob, reader: Reader): Blob {
  const object = tryDecodeObject(blob);
  return object === undefined ? blob : new TaggedObject(object, reader);
}

export async function taggedBlobAt(reader: Reader, link: Link<unknown>): Promise<Blob | undefined> {
  const blob = await blobAt(reader, link);
  return blob === undefined ? undefined : taggedBlob(blob, reader);
}

/** why: an object read of a scope has nothing at hand, whatever the scope gives it as, so each link of it is asked of a scope again. */
export async function blobOfScope(scope: Reader, link: Link<unknown>): Promise<Blob | undefined> {
  const blob = await blobAt(scope, link);
  return blob === undefined ? undefined : taggedBlob(blob, noBlobs);
}

/**
 * why: refused, as an object made of the bytes with nothing at hand would hide that whoever gave them left out the
 * blobs they link to.
 */
export const refusalOfObjectBytes = (blob: Blob): Error =>
  new Error(`${blob.link} is an object, and is given as bytes with nothing that reads what it links to`);
