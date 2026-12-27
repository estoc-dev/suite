import { DecodedObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, type Scope } from "./scope.ts";
import { TaggedObject } from "./tagged-object.ts";

/**
 * why: a link is asked of every scope that an object reached reads, and not once. An object that a scope gives with
 * a scope of its own reads that scope, so what another object reads for the link does not show that it reads it.
 */
export async function readReachedBlobs(
  root: TaggedObject,
  isLeftOut: (link: Link<unknown>) => boolean | Promise<boolean> = () => false,
): Promise<Blob[]> {
  const blobs = new Map<Link<unknown>, Blob>([[root.link, root]]);
  const linksAskedOf = new Map<Scope, Set<Link<unknown>>>();
  const pendingObjects = [root];
  for (let object = pendingObjects.pop(); object !== undefined; object = pendingObjects.pop()) {
    const askedLinks = linksAskedOf.get(object.scope) ?? new Set();
    linksAskedOf.set(object.scope, askedLinks);
    for (const targetLink of object.links) {
      if (askedLinks.has(targetLink)) continue;
      askedLinks.add(targetLink);
      if (await isLeftOut(targetLink)) continue;
      const blob = await object.readLinkedBlob(targetLink);
      if (!blobs.has(targetLink)) blobs.set(targetLink, blob);
      if (blob instanceof TaggedObject) pendingObjects.push(blob);
    }
  }
  return [...blobs.values()];
}

export class Closure implements Scope {
  readonly root: TaggedObject;
  readonly #blobs = new Map<Link<unknown>, Blob>();

  constructor(root: DecodedObject, blobs: Iterable<Blob>) {
    const givenBlobs = new Map<Link<unknown>, Blob>();
    for (const blob of blobs) givenBlobs.set(blob.link, blob);
    const reachedBlobs = new Map<Link<unknown>, Blob>([[root.link, root]]);
    const pendingObjects = [root];
    for (let object = pendingObjects.pop(); object !== undefined; object = pendingObjects.pop()) {
      for (const targetLink of object.links) {
        if (reachedBlobs.has(targetLink)) continue;
        const blob = givenBlobs.get(targetLink);
        if (blob === undefined) throw new AbsentBlob(targetLink);
        reachedBlobs.set(targetLink, blob);
        if (blob instanceof DecodedObject) pendingObjects.push(blob);
      }
    }
    this.root = new TaggedObject(root, this);
    this.#blobs.set(root.link, this.root);
    for (const [link, blob] of reachedBlobs) {
      if (link === root.link) continue;
      this.#blobs.set(link, blob instanceof DecodedObject ? new TaggedObject(blob, this) : blob);
    }
  }

  get blobs(): ReadonlyMap<Link<unknown>, Blob> {
    return this.#blobs;
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#blobs.get(link);
  }

  static async readFrom(root: TaggedObject): Promise<Closure> {
    return new Closure(root, await readReachedBlobs(root));
  }
}
