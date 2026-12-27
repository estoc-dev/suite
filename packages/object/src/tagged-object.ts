import { DecodedObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentLinkedBlob, ExtendedScope, emptyScope, type Scope } from "./scope.ts";

export class TaggedObject extends DecodedObject {
  declare readonly link: Link<TaggedObject>;
  // why: a getter keeps the scope out of copies and comparisons based on own enumerable properties.
  readonly #scope: Scope;

  /** must: `scope` gives each blob that the object links to. */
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

// why: an object that the scope gives with a scope of its own is tagged again, as what is read from it next would
// otherwise be read of that scope, and not of the one that was asked.
function taggedBlob(blob: Blob, scope: Scope): Blob {
  return blob instanceof DecodedObject ? new TaggedObject(blob, scope) : blob;
}

export async function resolveBlob(link: Link<unknown>, scope: Scope): Promise<Blob | undefined> {
  const blob = await scope.get(link);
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
