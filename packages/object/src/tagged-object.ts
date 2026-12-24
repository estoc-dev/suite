import { DecodedObject, tryDecodeObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, blobAt, type Scope } from "./scope.ts";

type BlobsByLink = ReadonlyMap<Link<unknown>, Blob>;

const noHeldBlobs: BlobsByLink = new Map();

export function blobsByLink(blobs: Iterable<Blob>): BlobsByLink {
  return new Map(Array.from(blobs, (blob) => [blob.link, blob]));
}

export let scopeOfObject: (object: TaggedObject) => Scope;
export let heldBlobsOfObject: (object: TaggedObject) => BlobsByLink;
// why: kept inside this package because `readReachedBlobs` follows the links of `TaggedObject` instances alone.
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
  readonly #scope: Scope;
  #heldBlobs: BlobsByLink = noHeldBlobs;

  constructor(source: Blob, scope: Scope) {
    super(source);
    this.#scope = scope;
  }

  async readLinkedBlob(link: Link<unknown>): Promise<Blob> {
    if (!this.links.includes(link)) throw new Error(`${this.link} does not link to ${link}`);
    const blob = await resolveBlob(link, this.#heldBlobs.get(link), this.#scope);
    if (blob === undefined) throw new AbsentLinkedBlob(this.link, link);
    return blob;
  }

  static {
    scopeOfObject = (object) => object.#scope;
    heldBlobsOfObject = (object) => object.#heldBlobs;
    bindHeldBlobs = (object, heldBlobs) => {
      object.#heldBlobs = heldBlobs;
    };
  }
}

function taggedBlob(blob: Blob, scope: Scope): Blob {
  const object = tryDecodeObject(blob);
  return object === undefined ? blob : new TaggedObject(object, scope);
}

export async function resolveBlob(
  link: Link<unknown>,
  heldBlob: Blob | undefined,
  scope: Scope,
): Promise<Blob | undefined> {
  if (heldBlob !== undefined) return heldBlob;
  const blob = await blobAt(scope, link);
  return blob === undefined ? undefined : taggedBlob(blob, scope);
}

/**
 * why: refused, as an object made of the bytes with nothing at hand would hide that whoever gave them left out the
 * blobs they link to.
 */
export const refusalOfObjectBytes = (blob: Blob): Error =>
  new Error(`${blob.link} is an object, and is given as bytes with nothing that reads what it links to`);
