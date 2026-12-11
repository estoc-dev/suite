import type { Link, Reader } from "@estoc/object";
import { closureIn } from "@estoc/store";

export class BlobWithClosure {
  readonly link: Link<unknown>;
  readonly bytes: Uint8Array;
  readonly reader: Reader;
  // why: private, so the compiler takes what `readFrom` made alone for one, and a function is given a reader
  // of the closure alone.
  readonly #closure: ReadonlyMap<Link<unknown>, Uint8Array>;

  private constructor(link: Link<unknown>, bytes: Uint8Array, closure: ReadonlyMap<Link<unknown>, Uint8Array>) {
    this.link = link;
    this.bytes = bytes;
    this.#closure = closure;
    this.reader = { get: (blobLink) => closure.get(blobLink) };
  }

  get closure(): ReadonlyMap<Link<unknown>, Uint8Array> {
    return this.#closure;
  }

  static async readFrom(reader: Reader, link: Link<unknown>): Promise<BlobWithClosure> {
    const closure = await closureIn(reader, link);
    const bytes = closure.get(link);
    if (bytes === undefined) throw new Error(`the closure of ${link} leaves it out`);
    return new BlobWithClosure(link, bytes, closure);
  }
}
