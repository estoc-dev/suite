import { DecodedObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, AbsentLinkedBlob, ExtendedScope, emptyScope, type Scope } from "./scope.ts";

export class TaggedObject extends DecodedObject {
  declare readonly link: Link<TaggedObject>;
  // why: a getter keeps the scope out of copies and comparisons based on own enumerable properties.
  readonly #scope: Scope;

  /** must: `scope` gives each blob that the object links to. */
  constructor(source: DecodedObject, scope: Scope) {
    super(source.bytes);
    this.#scope = scope;
  }

  async readLinkedBlob<T>(link: Link<T>): Promise<BlobAt<T>> {
    if (!this.links.includes(link)) throw new Error(`${this.link} does not link to ${link}`);
    const blob = await resolveBlob(link, this.#scope);
    if (blob === undefined) throw new AbsentLinkedBlob(this.link, link);
    return blob;
  }

  async readLinkedObject(link: Link<unknown>): Promise<TaggedObject> {
    return requireObject(await this.readLinkedBlob(link));
  }

  get scope(): Scope {
    return this.#scope;
  }
}

export class MalformedObject {
  readonly blob: Blob;
  readonly reason: string;

  constructor(blob: Blob, reason: string) {
    this.blob = blob;
    this.reason = reason;
  }
}

export function checkObject(blob: Blob): TaggedObject | MalformedObject {
  if (blob instanceof TaggedObject) return blob;
  try {
    new DecodedObject(blob.bytes);
  } catch (error) {
    return new MalformedObject(blob, error instanceof Error ? error.message : String(error));
  }
  throw refusalOfObjectBytes(blob);
}

function requireObject(blob: Blob): TaggedObject {
  const object = checkObject(blob);
  if (object instanceof MalformedObject) throw new Error(`${blob.link} is not an object: ${object.reason}`);
  return object;
}

// why: an object that the scope gives with a scope of its own is tagged again, as what is read from it next would
// otherwise be read of that scope, and not of the one that was asked.
function taggedBlob(blob: Blob, scope: Scope): Blob {
  return blob instanceof DecodedObject ? new TaggedObject(blob, scope) : blob;
}

/** why: what a link is told to lead to is a label that no bytes hold, so the blob read at the link keeps it. */
export type BlobAt<T> = Blob & { readonly link: Link<T> };

async function resolveBlob<T>(link: Link<T>, scope: Scope): Promise<BlobAt<T> | undefined> {
  const blob = await scope.get(link);
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the blob that a scope gives for a link is the one at that link.
  return blob === undefined ? undefined : (taggedBlob(blob, scope) as BlobAt<T>);
}

export async function readBlob<T>(link: Link<T>, scope: Scope): Promise<BlobAt<T>> {
  const blob = await resolveBlob(link, scope);
  if (blob === undefined) throw new AbsentBlob(link);
  return blob;
}

export async function readObject(link: Link<unknown>, scope: Scope): Promise<TaggedObject> {
  return requireObject(await readBlob(link, scope));
}

export function scopeHolding(blob: Blob): Scope {
  refuseObjectBytes(blob);
  return new ExtendedScope(blob instanceof TaggedObject ? blob.scope : emptyScope, [blob]);
}

/**
 * why: refused, as an object made of the bytes with nothing at hand would hide that whoever gave them left out the
 * blobs they link to.
 */
export function refuseObjectBytes(blob: Blob): void {
  if (blob instanceof DecodedObject && !(blob instanceof TaggedObject)) throw refusalOfObjectBytes(blob);
}

const refusalOfObjectBytes = (blob: Blob): Error =>
  new Error(`${blob.link} is an object, and is given as bytes with nothing that reads what it links to`);
