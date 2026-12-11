import {
  type EncodedObject,
  type Link,
  namedSchemaAt,
  type Reader,
  readObjectFitting,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import { closureIn, linksIn } from "@estoc/store";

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

  blobAt(link: Link<unknown>): Promise<BlobWithClosure> {
    return link === this.link ? Promise.resolve(this) : BlobWithClosure.readFrom(this.reader, link);
  }

  get namedSchema(): Link<Schema> | undefined {
    return namedSchemaAt(this.link, this.bytes);
  }

  get links(): Iterable<Link<unknown>> {
    return linksIn(this.link, this.bytes);
  }

  objectOf<F extends ValueMap>(schema: Schema<F>): Promise<EncodedObject<F> | undefined> {
    return readObjectFitting(this.reader, this.link, schema);
  }
}
