import { type DecodedObject, tryDecodeObject } from "./decoded-object.ts";
import type { Blob, Link } from "./link.ts";
import { AbsentBlob, type Reader } from "./reader.ts";
import { TaggedObject } from "./tagged-object.ts";

type LinkOfObject<O> = readonly [object: O, targetLink: Link<unknown>];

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

export class Closure implements Reader {
  readonly root: TaggedObject;
  readonly #blobs: ReadonlyMap<Link<unknown>, Blob>;

  constructor(root: TaggedObject, blobs: Iterable<Blob>) {
    const given = new Map<Link<unknown>, Blob>();
    for (const blob of blobs) given.set(blob.link, blob);
    const collecting = collectClosure<DecodedObject>(root, tryDecodeObject);
    let step = collecting.next();
    while (!step.done) {
      const [, targetLink] = step.value;
      const blob = given.get(targetLink);
      if (blob === undefined) throw new AbsentBlob(targetLink);
      step = collecting.next(blob);
    }
    // why: each object, the root among them, is held as one that reads the blobs here, so what is read of
    // the closure reads nothing of what its blobs were read of.
    this.root = new TaggedObject(root, this);
    this.#blobs = new Map(
      Array.from(step.value, ([link, blob]) => {
        if (link === root.link) return [link, this.root];
        const object = tryDecodeObject(blob);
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

  static async readFrom(root: TaggedObject): Promise<Closure> {
    const collecting = collectClosure<TaggedObject>(root, (blob) => (blob instanceof TaggedObject ? blob : undefined));
    let step = collecting.next();
    while (!step.done) {
      const [object, targetLink] = step.value;
      step = collecting.next(await object.readLinkedBlob(targetLink));
    }
    return new Closure(root, step.value.values());
  }
}
