import { type Implementation, Implementations, type TaggedObject } from "@estoc/object";
import { Lineage } from "./lineage.ts";

/**
 * must: a schema does not say which version it follows, and a schema lineage says it with no more
 * authority than any other: the program chooses which one to take.
 */
export class SchemaLineage<T> {
  readonly lineage: Lineage;
  readonly #implementations: Implementations<T>;

  constructor(versions: readonly [Implementation<T>, ...Implementation<T>[]]) {
    const [first, ...later] = versions;
    this.lineage = later.reduce((earlier, { schema }) => earlier.appending(schema), Lineage.startingWith(first.schema));
    this.#implementations = new Implementations(versions);
  }

  read(object: TaggedObject): Promise<T> {
    return this.#implementations.read(object);
  }

  hasSchemaNamedBy(object: TaggedObject): boolean {
    return this.lineage.items.includes(object.descriptor);
  }
}
