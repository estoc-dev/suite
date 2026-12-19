import type { Blob, Link } from "./link.ts";
import { AbsentBlob, type Reader, readBlob, TaggedObject, taggedObjectOf } from "./object.ts";

function* collectClosure(root: TaggedObject): Generator<Link<unknown>, Map<Link<unknown>, Blob>, Blob> {
  const blobs = new Map<Link<unknown>, Blob>([[root.link, root]]);
  const pendingObjects = [root];
  for (let object = pendingObjects.pop(); object !== undefined; object = pendingObjects.pop()) {
    for (const targetLink of object.links) {
      if (blobs.has(targetLink)) continue;
      const blob = yield targetLink;
      blobs.set(targetLink, blob);
      const target = taggedObjectOf(blob);
      if (target !== undefined) pendingObjects.push(target);
    }
  }
  return blobs;
}

export class Closure<O extends TaggedObject> implements Reader {
  readonly root: O;
  // why: private, so the compiler takes what the constructor made alone for a closure.
  readonly #blobs: ReadonlyMap<Link<unknown>, Blob>;

  constructor(root: O, blobs: Iterable<Blob>) {
    const given = new Map<Link<unknown>, Blob>();
    for (const blob of blobs) given.set(blob.link, blob);
    const collecting = collectClosure(root);
    let step = collecting.next();
    while (!step.done) {
      const blob = given.get(step.value);
      if (blob === undefined) throw new AbsentBlob(step.value);
      step = collecting.next(blob);
    }
    this.root = root;
    this.#blobs = step.value;
  }

  get blobs(): ReadonlyMap<Link<unknown>, Blob> {
    return this.#blobs;
  }

  get(link: Link<unknown>): Blob | undefined {
    return this.#blobs.get(link);
  }

  static async readFrom(reader: Reader, link: Link<unknown>): Promise<Closure<TaggedObject>> {
    const rootBlob = await readBlob(reader, link);
    let root: TaggedObject;
    try {
      root = new TaggedObject(rootBlob);
    } catch (cause) {
      throw new Error(`${link} is not an object, and only an object has a closure`, { cause });
    }
    const collecting = collectClosure(root);
    let step = collecting.next();
    while (!step.done) step = collecting.next(await readBlob(reader, step.value));
    return new Closure(root, step.value.values());
  }
}
