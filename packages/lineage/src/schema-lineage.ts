import { type Bytes, type Implementations, type Link, type Reader, UntypedObject } from "@estoc/object";
import type { Lineage } from "./lineage.ts";

/**
 * must: a schema does not say which version it follows, and the lineage says it with no more
 * authority than any other: the same versions in the same order give the same head.
 */
export class SchemaLineage<T> {
  readonly lineage: Lineage;
  readonly blobs: readonly Bytes<unknown>[];
  readonly #implementations: Implementations<T>;

  constructor(lineage: Lineage, schemaBlobs: readonly Bytes<unknown>[], implementations: Implementations<T>) {
    this.lineage = lineage;
    this.blobs = [...lineage.blobs, ...schemaBlobs];
    this.#implementations = implementations;
  }

  read(link: Link<unknown>, reader: Reader): Promise<T> {
    return this.#implementations.read(link, reader);
  }

  hasSchemaNamedBy(blob: Bytes<unknown>): boolean {
    return this.lineage.items.includes(new UntypedObject(blob).descriptor);
  }
}
