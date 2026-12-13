import type { Bytes, Link, Reader } from "@estoc/object";
import { closureIn } from "@estoc/store";

export class Closure {
  readonly root: Bytes<unknown>;
  readonly reader: Reader;
  // why: private, so the compiler takes what `readFrom` made alone for one, and a function is given a reader
  // of the closure alone.
  readonly #blobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>;

  private constructor(root: Bytes<unknown>, blobs: ReadonlyMap<Link<unknown>, Bytes<unknown>>) {
    this.root = root;
    this.#blobs = blobs;
    this.reader = { get: (link) => blobs.get(link) };
  }

  get blobs(): ReadonlyMap<Link<unknown>, Bytes<unknown>> {
    return this.#blobs;
  }

  static async readFrom(reader: Reader, link: Link<unknown>): Promise<Closure> {
    const blobs = await closureIn(reader, link);
    const root = blobs.get(link);
    if (root === undefined) throw new Error(`the closure of ${link} leaves it out`);
    return new Closure(root, blobs);
  }
}
