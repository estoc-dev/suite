import type { Link } from "./link.ts";
import { type Reader, readBlob, TypedObject, UntypedObject } from "./object.ts";
import type { ValueMap } from "./object-format.ts";
import type { SchemaObject } from "./schema.ts";

export interface Implementation<T, F extends ValueMap = ValueMap> {
  readonly schema: SchemaObject<F>;
  read(object: TypedObject<F>, reader: Reader): T | Promise<T>;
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

  async read(link: Link<unknown>, reader: Reader): Promise<T> {
    const blob = await readBlob(reader, link);
    const { descriptor } = new UntypedObject(blob);
    const implementation = this.implementationOf(descriptor);
    if (implementation === undefined) throw new Error(`${descriptor} is not a schema read here`);
    return implementation.read(new TypedObject(blob, implementation.schema), reader);
  }
}
