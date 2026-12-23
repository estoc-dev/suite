import type { Link } from "./link.ts";
import { DataObject } from "./object.ts";
import { noBlobs, type Reader } from "./reader.ts";
import type { SchemaObject } from "./schema.ts";
import type { TaggedObject } from "./tagged-object.ts";

export interface Implementation<T, S extends SchemaObject = SchemaObject> {
  readonly schema: S;
  read(object: DataObject<S>, scope: Reader): T | Promise<T>;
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

  implementationOf(type: Link<unknown>): I | undefined {
    return this.#implementations.get(type);
  }

  async read(object: TaggedObject, scope: Reader = noBlobs): Promise<T> {
    const implementation = this.implementationOf(object.type);
    if (implementation === undefined) throw new Error(`${object.type} is not a schema read here`);
    return implementation.read(new DataObject(object, implementation.schema), scope);
  }
}
