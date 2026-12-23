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
/**
 * why: apart from the constructor, which any package calls with blobs of its own. What an object holds is given by
 * a reference, a schema or a closure, where an object is held as a `TaggedObject`, which is what a closure is read
 * through.
 */
export let bindHeldBlobs: (object: TaggedObject, heldBlobs: BlobsByLink) => void;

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
  #heldBlobs: BlobsByLink = noHeldBlobs;

  constructor(source: Blob, linkedBlobs: Reader = noBlobs) {
    super(source);
    this.#linkedBlobs = linkedBlobs;
  }

  async readLinkedBlob(link: Link<unknown>, scope: Reader = noBlobs): Promise<Blob> {
    if (!this.links.includes(link)) throw new Error(`${this.link} does not link to ${link}`);
    const blob = await resolveBlob(link, this.#heldBlobs.get(link), this.#linkedBlobs, scope);
    if (blob === undefined) throw new AbsentLinkedBlob(this.link, link);
    return blob;
  }

  static {
    readerOfObject = (object) => object.#linkedBlobs;
    heldBlobsOfObject = (object) => object.#heldBlobs;
    bindHeldBlobs = (object, heldBlobs) => {
      object.#heldBlobs = heldBlobs;
    };
  }
}

function taggedBlob(blob: Blob, reader: Reader): Blob {
  const object = tryDecodeObject(blob);
  return object === undefined ? blob : new TaggedObject(object, reader);
}

export async function resolveBlob(
  link: Link<unknown>,
  heldBlob: Blob | undefined,
  reader: Reader,
  scope: Reader,
): Promise<Blob | undefined> {
  if (heldBlob !== undefined) return heldBlob;
  const blobOfReader = await blobAt(reader, link);
  if (blobOfReader !== undefined) return taggedBlob(blobOfReader, reader);
  const blobOfScope = await blobAt(scope, link);
  // why: tagged with no reader and not with the scope, as each read is given its scope, so an object does not keep the one it was read of.
  return blobOfScope === undefined ? undefined : taggedBlob(blobOfScope, noBlobs);
}

/**
 * why: refused, as an object made of the bytes with nothing at hand would hide that whoever gave them left out the
 * blobs they link to.
 */
export const refusalOfObjectBytes = (blob: Blob): Error =>
  new Error(`${blob.link} is an object, and is given as bytes with nothing that reads what it links to`);
