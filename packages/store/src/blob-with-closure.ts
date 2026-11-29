import {
  type EncodedObject,
  type Link,
  namedSchemaAt,
  objectValueAt,
  type Reader,
  readObject,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import { closureIn, linksIn } from "./batch.ts";

/** A blob that an index reads, with the bytes of its closure, which are all that a part is given to read. */
export class BlobWithClosure {
  readonly link: Link<unknown>;
  readonly bytes: Uint8Array;
  readonly closure: ReadonlyMap<Link<unknown>, Uint8Array>;
  readonly reader: Reader;

  private constructor(link: Link<unknown>, bytes: Uint8Array, closure: ReadonlyMap<Link<unknown>, Uint8Array>) {
    this.link = link;
    this.bytes = bytes;
    this.closure = closure;
    this.reader = { get: (blobLink) => closure.get(blobLink) };
  }

  static async readFrom(reader: Reader, link: Link<unknown>): Promise<BlobWithClosure> {
    const closure = await closureIn(reader, link);
    const bytes = closure.get(link);
    if (bytes === undefined) throw new Error(`the closure of ${link} leaves it out`);
    return new BlobWithClosure(link, bytes, closure);
  }

  /** `link` is of a blob in the closure. */
  blobAt(link: Link<unknown>): Promise<BlobWithClosure> {
    return link === this.link ? Promise.resolve(this) : BlobWithClosure.readFrom(this.reader, link);
  }

  /** None where the blob is not an object. */
  get namedSchema(): Link<Schema> | undefined {
    return namedSchemaAt(this.link, this.bytes);
  }

  /** The links written in the object, and none where the blob is not an object. */
  get links(): Iterable<Link<unknown>> {
    return linksIn(this.link, this.bytes);
  }

  /** None where the blob names `schema` and does not fit it, as where it is not an object or names another. */
  async objectOf<F extends ValueMap>(schema: Schema<F>): Promise<EncodedObject<F> | undefined> {
    if (this.namedSchema !== schema.link) return undefined;
    const { data } = objectValueAt(this.link, this.bytes);
    return schema.problemsIn(data).length === 0 ? readObject(this.reader, this.link, schema) : undefined;
  }
}
