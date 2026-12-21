import { type DecodedObject, decodedObjectOf } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, type Reader } from "./reader.ts";
import { TaggedObject } from "./tagged-object.ts";

type LinkOfObject<O> = readonly [object: O, targetLink: Link<unknown>];

/** why: `O` is the object that each blob given back is, where it is one, so the next link is read of what gave it. */
function* collectClosure<O extends DecodedObject>(
  root: O,
  objectOf: (blob: Blob) => O | undefined,
): Generator<LinkOfObject<O>, Map<Link<unknown>, Blob>, Blob> {
  const blobs = new Map<Link<unknown>, Blob>([[root.link, root]]);
  const pendingObjects = [root];
  for (let object = pendingObjects.pop(); object !== undefined; object = pendingObjects.pop()) {
    for (const targetLink of object.links) {
      if (blobs.has(targetLink)) continue;
      const blob = yield [object, targetLink];
      blobs.set(targetLink, blob);
      const target = objectOf(blob);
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
    const collecting = collectClosure<DecodedObject>(root, decodedObjectOf);
    let step = collecting.next();
    while (!step.done) {
      const [, targetLink] = step.value;
      const blob = given.get(targetLink);
      if (blob === undefined) throw new AbsentBlob(targetLink);
      step = collecting.next(blob);
    }
    this.root = root;
    // why: each object is held as one that reads the blobs here, so the closure reads nothing of what its
    // blobs were read of.
    this.#blobs = new Map(
      Array.from(step.value, ([link, blob]) => {
        const object = decodedObjectOf(blob);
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

  static async readFrom<O extends TaggedObject>(root: O): Promise<Closure<O>> {
    const collecting = collectClosure<TaggedObject>(root, (blob) => (blob instanceof TaggedObject ? blob : undefined));
    let step = collecting.next();
    while (!step.done) {
      const [object, targetLink] = step.value;
      step = collecting.next(await object.readLinkedBlob(targetLink));
    }
    return new Closure(root, step.value.values());
  }
}
