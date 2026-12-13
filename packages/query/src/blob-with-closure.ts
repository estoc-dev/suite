import type { Bytes, Link, Reader } from "@estoc/object";
import { closureIn } from "@estoc/store";

export class BlobWithClosure {
  readonly blob: Bytes<unknown>;
  readonly reader: Reader;
  // why: private, so the compiler takes what `readFrom` made alone for one, and a function is given a reader
  // of the closure alone.
  readonly #closure: ReadonlyMap<Link<unknown>, Bytes<unknown>>;

  private constructor(blob: Bytes<unknown>, closure: ReadonlyMap<Link<unknown>, Bytes<unknown>>) {
    this.blob = blob;
    this.#closure = closure;
    this.reader = { get: (link) => closure.get(link) };
  }

  get closure(): ReadonlyMap<Link<unknown>, Bytes<unknown>> {
    return this.#closure;
  }

  static async readFrom(reader: Reader, link: Link<unknown>): Promise<BlobWithClosure> {
    const closure = await closureIn(reader, link);
    const blob = closure.get(link);
    if (blob === undefined) throw new Error(`the closure of ${link} leaves it out`);
    return new BlobWithClosure(blob, closure);
  }
}
