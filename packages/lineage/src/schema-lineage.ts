import {
  type Blob,
  type Implementation,
  Implementations,
  type Link,
  type Reader,
  type TaggedObject,
} from "@estoc/object";
import { Lineage } from "./lineage.ts";

/**
 * must: a schema does not say which version it follows, and a schema lineage says it with no more
 * authority than any other: the program chooses which one to take.
 */
export class SchemaLineage<T> {
  readonly lineage: Lineage;
  readonly blobs: readonly Blob[];
  readonly #implementations: Implementations<T>;

  constructor(versions: readonly [Implementation<T>, ...Implementation<T>[]]) {
    const [first, ...later] = versions;
    this.lineage = later.reduce((earlier, { schema }) => earlier.appending(schema), Lineage.startingWith(first.schema));
    this.blobs = [...this.lineage.blobs, ...versions.flatMap(({ schema }) => schema.blobs)];
    this.#implementations = new Implementations(versions);
  }

  read(link: Link<unknown>, reader: Reader): Promise<T> {
    return this.#implementations.read(link, reader);
  }

  hasSchemaNamedBy(object: TaggedObject): boolean {
    return this.lineage.items.includes(object.descriptor);
  }
}
