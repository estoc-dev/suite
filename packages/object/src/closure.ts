import type { Blob, Link } from "./link.ts";
import { AbsentBlob, type Reader, readBlob, TaggedObject, taggedObjectOf } from "./object.ts";

type LinkOfObject = readonly [object: TaggedObject, targetLink: Link<unknown>];

function* collectClosure(root: TaggedObject): Generator<LinkOfObject, Map<Link<unknown>, Blob>, Blob> {
  const blobs = new Map<Link<unknown>, Blob>([[root.link, root]]);
  const pendingObjects = [root];
  for (let object = pendingObjects.pop(); object !== undefined; object = pendingObjects.pop()) {
    for (const targetLink of object.links) {
      if (blobs.has(targetLink)) continue;
      const blob = yield [object, targetLink];
      blobs.set(targetLink, blob);
      const target = taggedObjectOf(blob);
      if (target !== undefined) pendingObjects.push(target);
    }
  }
  return blobs;
}

export class Closure<O extends TaggedObject> implements Reader {
  readonly root: O;
  readonly #blobs: ReadonlyMap<Link<unknown>, Blob>;

  constructor(root: O, blobs: Iterable<Blob>) {
    const given = new Map<Link<unknown>, Blob>();
    for (const blob of blobs) given.set(blob.link, blob);
    const collecting = collectClosure(root);
    let step = collecting.next();
    while (!step.done) {
      const [, targetLink] = step.value;
      const blob = given.get(targetLink);
      if (blob === undefined) throw new AbsentBlob(targetLink);
      step = collecting.next(blob);
    }
    this.root = root;
    // why: a blob given here may be an object that reads more than this closure, so each object is held as one
    // that reads the closure.
    this.#blobs = new Map(
      Array.from(step.value, ([link, blob]) => {
        const object = taggedObjectOf(blob);
        return [link, object === undefined ? blob : new TaggedObject(object, this)];
      }),
    );
  }

  get blobs(): ReadonlyMap<Link<unknown>, Blob> {
    return this.#blobs;
  }

  get(link: Link<unknown>): Blob | undefined {
    return this.#blobs.get(link);
  }

  static readFrom<O extends TaggedObject>(object: O): Promise<Closure<O>>;
  static readFrom(reader: Reader, link: Link<unknown>): Promise<Closure<TaggedObject>>;
  static async readFrom(
    ...source: [object: TaggedObject] | [reader: Reader, link: Link<unknown>]
  ): Promise<Closure<TaggedObject>> {
    const root = source.length === 1 ? source[0] : await readRoot(...source);
    const collecting = collectClosure(root);
    let step = collecting.next();
    while (!step.done) {
      const [object, targetLink] = step.value;
      step = collecting.next(await object.readLinkedBlob(targetLink));
    }
    return new Closure(root, step.value.values());
  }
}

async function readRoot(reader: Reader, link: Link<unknown>): Promise<TaggedObject> {
  const blob = await readBlob(reader, link);
  try {
    return new TaggedObject(blob, reader);
  } catch (cause) {
    throw new Error(`${link} is not an object, and only an object has a closure`, { cause });
  }
}
