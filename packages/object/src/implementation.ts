import type { Link } from "./link.ts";
import { DataObject, type Reader, readBlob, TaggedObject } from "./object.ts";
import type { SchemaObject } from "./schema.ts";

export interface Implementation<T, S extends SchemaObject = SchemaObject> {
  readonly schema: S;
  read(object: DataObject<S>, reader: Reader): T | Promise<T>;
}

export class Implementations<T, I extends Implementation<T> = Implementation<T>> {
  readonly #implementations: ReadonlyMap<Link<unknown>, I>;

  // why: naming `T` beside `I` lets it be inferred from the implementations rather than left unknown.
  constructor(implementations: Iterable<I & Implementation<T>>) {
    const byLink = new Map<Link<unknown>, I>();
    for (const implementation of implementations) {
      const { link } = implementation.schema;
      if (byLink.has(link)) throw new Error(`${link} is given two implementations`);
      byLink.set(link, implementation);
    }
    this.#implementations = byLink;
  }

  implementationOf(descriptor: Link<unknown>): I | undefined {
    return this.#implementations.get(descriptor);
  }

  /** must: the reader holds the closure of the object, which reads what it links to from the reader. */
  async read(link: Link<unknown>, reader: Reader): Promise<T> {
    const object = new TaggedObject(await readBlob(reader, link), reader);
    const implementation = this.implementationOf(object.descriptor);
    if (implementation === undefined) throw new Error(`${object.descriptor} is not a schema read here`);
    return implementation.read(new DataObject(object, implementation.schema), reader);
  }
}
