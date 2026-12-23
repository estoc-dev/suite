import { type DecodedObject, tryDecodeObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, noBlobs, type Reader } from "./reader.ts";
import { bindHeldBlobs, TaggedObject } from "./tagged-object.ts";

type LinkOfObject<O> = readonly [object: O, targetLink: Link<unknown>];

function* collectReachedBlobs<O extends DecodedObject>(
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

export async function readReachedBlobs(
  root: TaggedObject,
  isLeftOut: (link: Link<unknown>) => boolean | Promise<boolean> = () => false,
  scope: Reader = noBlobs,
): Promise<Blob[]> {
  const walk = collectReachedBlobs<TaggedObject>(root, (blob) => (blob instanceof TaggedObject ? blob : undefined));
  let step = walk.next();
  while (!step.done) {
    const [object, targetLink] = step.value;
    step = walk.next((await isLeftOut(targetLink)) ? undefined : await object.readLinkedBlob(targetLink, scope));
  }
  return [...step.value.values()];
}

export class Closure implements Reader {
  readonly root: TaggedObject;
  readonly #blobs = new Map<Link<unknown>, Blob>();

  constructor(root: DecodedObject, blobs: Iterable<Blob>) {
    const given = new Map<Link<unknown>, Blob>();
    for (const blob of blobs) given.set(blob.link, blob);
    const walk = collectReachedBlobs<DecodedObject>(root, tryDecodeObject);
    let step = walk.next();
    while (!step.done) {
      const [, targetLink] = step.value;
      const blob = given.get(targetLink);
      if (blob === undefined) throw new AbsentBlob(targetLink);
      step = walk.next(blob);
    }
    // why: each object of a closure holds the blobs of the closure, so they are one map, filled once the objects are made.
    this.root = this.#objectHolding(root);
    for (const [link, blob] of step.value) {
      const object = tryDecodeObject(blob);
      const heldBlob = object === undefined ? blob : this.#objectHolding(object);
      this.#blobs.set(link, link === root.link ? this.root : heldBlob);
    }
  }

  #objectHolding(object: DecodedObject): TaggedObject {
    const heldObject = new TaggedObject(object);
    bindHeldBlobs(heldObject, this.#blobs);
    return heldObject;
  }

  get blobs(): ReadonlyMap<Link<unknown>, Blob> {
    return this.#blobs;
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#blobs.get(link);
  }

  static async readFrom(root: TaggedObject, scope: Reader = noBlobs): Promise<Closure> {
    return new Closure(root, await readReachedBlobs(root, undefined, scope));
  }
}
