import { DecodedObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, blobAt, type Scope } from "./scope.ts";

type BlobsByLink = ReadonlyMap<Link<unknown>, Blob>;

const noHeldBlobs: BlobsByLink = new Map();

export function blobsByLink(blobs: Iterable<Blob>): BlobsByLink {
  return new Map(Array.from(blobs, (blob) => [blob.link, blob]));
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
  // why: private under a getter each and not properties, so that what compares or copies an object by its
  // properties takes its bytes and what is parsed of them, and not what it is read of.
  readonly #scope: Scope;
  #heldBlobs: BlobsByLink = noHeldBlobs;

  constructor(source: DecodedObject, scope: Scope) {
    super(source.bytes);
    this.#scope = scope;
  }

  async readLinkedBlob(link: Link<unknown>): Promise<Blob> {
    if (!this.links.includes(link)) throw new Error(`${this.link} does not link to ${link}`);
    const blob = await resolveBlob(link, this.#heldBlobs.get(link), this.#scope);
    if (blob === undefined) throw new AbsentLinkedBlob(this.link, link);
    return blob;
  }

  get scope(): Scope {
    return this.#scope;
  }

  get heldBlobs(): BlobsByLink {
    return this.#heldBlobs;
  }

  bindHeldBlobs(heldBlobs: BlobsByLink): void {
    this.#heldBlobs = heldBlobs;
  }
}

function taggedBlob(blob: Blob, scope: Scope): Blob {
  return blob instanceof DecodedObject ? new TaggedObject(blob, scope) : blob;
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
