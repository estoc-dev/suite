import {
  type EncodedObject,
  type Link,
  namedSchemaAt,
  type Reader,
  readObjectNaming,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import { closureIn, linksIn } from "./batch.ts";

/** A blob that an index reads, with the bytes of its closure, which are all that a part is given to read. */
export class Member {
  readonly link: Link<unknown>;
  readonly bytes: Uint8Array;
  /** Each blob in the closure of this one, its own among them. */
  readonly closure: ReadonlyMap<Link<unknown>, Uint8Array>;
  readonly reader: Reader;

  private constructor(link: Link<unknown>, bytes: Uint8Array, closure: ReadonlyMap<Link<unknown>, Uint8Array>) {
    this.link = link;
    this.bytes = bytes;
    this.closure = closure;
    this.reader = { get: (blobLink) => closure.get(blobLink) };
  }

  static async readFrom(reader: Reader, link: Link<unknown>): Promise<Member> {
    const closure = await closureIn(reader, link);
    const bytes = closure.get(link);
    if (bytes === undefined) throw new Error(`the closure of ${link} leaves it out`);
    return new Member(link, bytes, closure);
  }

  /** `link` is of a blob in the closure. */
  memberAt(link: Link<unknown>): Promise<Member> {
    return link === this.link ? Promise.resolve(this) : Member.readFrom(this.reader, link);
  }

  /** None where the blob is not an object. */
  get namedSchema(): Link<Schema> | undefined {
    return namedSchemaAt(this.link, this.bytes);
  }

  /** The links written in the object, and none where the blob is not an object. */
  get links(): Iterable<Link<unknown>> {
    return linksIn(this.link, this.bytes);
  }

  objectOf<F extends ValueMap>(schema: Schema<F>): Promise<EncodedObject<F> | undefined> {
    return readObjectNaming(this.reader, this.link, schema);
  }
}
