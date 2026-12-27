import { DecodedObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, Scope } from "./scope.ts";
import { TaggedObject } from "./tagged-object.ts";

type LinkOfObject<O> = readonly [object: O, targetLink: Link<unknown>];

function* walkReachedBlobs<O extends DecodedObject>(
  root: O,
  objectOf: (blob: Blob) => O | undefined,
): Generator<LinkOfObject<O>, Map<Link<unknown>, Blob>, Blob | undefined> {
  const blobs = new Map<Link<unknown>, Blob>([[root.link, root]]);
  const pendingObjects = [root];
  for (let object = pendingObjects.pop(); object !== undefined; object = pendingObjects.pop()) {
    for (const targetLink of object.links) {
      if (blobs.has(targetLink)) continue;
      const blob = yield [object, targetLink];
      if (blob === undefined) continue;
      blobs.set(targetLink, blob);
      const target = objectOf(blob);
      if (target !== undefined) pendingObjects.push(target);
    }
  }
  return blobs;
}

const decodedObjectOf = (blob: Blob): DecodedObject | undefined => (blob instanceof DecodedObject ? blob : undefined);

/** why: a link that `givenBlobs` hold no blob for is followed no further, and whoever reads the blobs over a scope asks it for that link. */
export function collectReachedBlobs(root: DecodedObject, givenBlobs: Iterable<Blob>): Blob[] {
  const blobsByLink = new Map(Array.from(givenBlobs, (blob) => [blob.link, blob]));
  const walk = walkReachedBlobs(root, decodedObjectOf);
  let step = walk.next();
  while (!step.done) step = walk.next(blobsByLink.get(step.value[1]));
  return [...step.value.values()];
}

export async function readReachedBlobs(
  root: TaggedObject,
  isLeftOut: (link: Link<unknown>) => boolean | Promise<boolean> = () => false,
): Promise<Blob[]> {
  const walk = walkReachedBlobs<TaggedObject>(root, (blob) => (blob instanceof TaggedObject ? blob : undefined));
  let step = walk.next();
  while (!step.done) {
    const [object, targetLink] = step.value;
    step = walk.next((await isLeftOut(targetLink)) ? undefined : await object.readLinkedBlob(targetLink));
  }
  return [...step.value.values()];
}

export class Closure {
  readonly root: TaggedObject;
  readonly scope = new Scope((link) => this.get(link));
  readonly #blobs = new Map<Link<unknown>, Blob>();

  constructor(root: DecodedObject, blobs: Iterable<Blob>) {
    const givenBlobs = new Map<Link<unknown>, Blob>();
    for (const blob of blobs) givenBlobs.set(blob.link, blob);
    const walk = walkReachedBlobs(root, decodedObjectOf);
    let step = walk.next();
    while (!step.done) {
      const [, targetLink] = step.value;
      const blob = givenBlobs.get(targetLink);
      if (blob === undefined) throw new AbsentBlob(targetLink);
      step = walk.next(blob);
    }
    this.root = new TaggedObject(root, this.scope);
    this.#blobs.set(root.link, this.root);
    for (const [link, blob] of step.value) {
      if (link === root.link) continue;
      this.#blobs.set(link, blob instanceof DecodedObject ? new TaggedObject(blob, this.scope) : blob);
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
