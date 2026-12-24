import { DecodedObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, blobAt, ExtendedScope, emptyScope, type Scope } from "./scope.ts";

export class AbsentLinkedBlob extends AbsentBlob {
  readonly linkingObject: Link<TaggedObject>;

  constructor(linkingObject: Link<TaggedObject>, link: Link<unknown>) {
    super(link);
    this.linkingObject = linkingObject;
  }
}

export class TaggedObject extends DecodedObject {
  declare readonly link: Link<TaggedObject>;
  // why: private under a getter and not a property, so that what compares or copies an object by its own
  // enumerable properties takes its bytes and what is parsed of them, and not what it is read of.
  readonly #scope: Scope;

  constructor(source: DecodedObject, scope: Scope) {
    super(source.bytes);
    this.#scope = scope;
  }

  async readLinkedBlob(link: Link<unknown>): Promise<Blob> {
    if (!this.links.includes(link)) throw new Error(`${this.link} does not link to ${link}`);
    const blob = await resolveBlob(link, this.#scope);
    if (blob === undefined) throw new AbsentLinkedBlob(this.link, link);
    return blob;
  }

  get scope(): Scope {
    return this.#scope;
  }
}

// why: an object that the scope gives with a scope of its own is read of this scope all the same, so that a scope
// that leaves out a blob is not made whole by what its objects were read of.
function taggedBlob(blob: Blob, scope: Scope): Blob {
  return blob instanceof DecodedObject ? new TaggedObject(blob, scope) : blob;
}

export async function resolveBlob(link: Link<unknown>, scope: Scope): Promise<Blob | undefined> {
  const blob = await blobAt(scope, link);
  return blob === undefined ? undefined : taggedBlob(blob, scope);
}

export function scopeHolding(blob: Blob): Scope {
  if (blob instanceof DecodedObject && !(blob instanceof TaggedObject)) throw refusalOfObjectBytes(blob);
  return new ExtendedScope(blob instanceof TaggedObject ? blob.scope : emptyScope, [blob]);
}

/**
 * why: refused, as an object made of the bytes with nothing at hand would hide that whoever gave them left out the
 * blobs they link to.
 */
export const refusalOfObjectBytes = (blob: Blob): Error =>
  new Error(`${blob.link} is an object, and is given as bytes with nothing that reads what it links to`);
