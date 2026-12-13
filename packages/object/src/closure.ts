import type { Bytes, Link } from "./link.ts";
import { type Reader, readBlob, UntypedObject, untypedObjectOf } from "./object.ts";

export class Closure<O extends UntypedObject> implements Reader {
  readonly root: O;
  // why: private, so the compiler takes what `readFrom` made alone for a closure.
  readonly #blobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>;

  private constructor(root: O, blobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>) {
    this.root = root;
    this.#blobs = blobs;
  }

  get blobs(): ReadonlyMap<Link<unknown>, Bytes<unknown>> {
    return this.#blobs;
  }

  get(link: Link<unknown>): Bytes<unknown> | undefined {
    return this.#blobs.get(link);
  }

  static async readFrom(reader: Reader, link: Link<unknown>): Promise<Closure<UntypedObject>> {
    const rootBlob = await readBlob(reader, link);
    let root: UntypedObject;
    try {
      root = new UntypedObject(rootBlob);
    } catch (cause) {
      throw new Error(`${link} is not an object, and only an object has a closure`, { cause });
    }
    const blobs = new Map<Link<unknown>, Bytes<unknown>>([[link, rootBlob]]);
    const pendingObjects = [root];
    for (let object = pendingObjects.pop(); object !== undefined; object = pendingObjects.pop()) {
      for (const targetLink of object.links) {
        if (blobs.has(targetLink)) continue;
        const blob = await readBlob(reader, targetLink);
        blobs.set(targetLink, blob);
        const target = untypedObjectOf(blob);
        if (target !== undefined) pendingObjects.push(target);
      }
    }
    return new Closure(root, blobs);
  }
}
