import { blobsOf, type EncodedObject, linkOf, type SchemaObject, type ValueMap } from "@estoc/object";
import type { RowsExpression } from "./expression.ts";
import type { LinkedObjects } from "./linked-objects.ts";
import type { RowsOrderedBy } from "./ordering.ts";

/**
 * - why: a private field, and the class of each kind exported as a type alone, so the compiler takes no
 *   object written out for rows declared, and another module makes them by the function beside the class.
 * - why: made of the object that declares them and of what its links lead to, and of nothing else, so rows
 *   hold what their object tells alone. The class of each kind holds each field that the object names to
 *   the rows it links to, and a queryable reads them without checking them again.
 */
export abstract class DeclaredRows<D extends ValueMap = ValueMap> {
  abstract readonly of: string;
  abstract readonly rowSchema: SchemaObject;
  readonly object: EncodedObject<D>;
  readonly #linked: LinkedObjects;

  constructor(object: EncodedObject<D>, linked: LinkedObjects) {
    this.object = object;
    this.#linked = linked;
  }

  get rowsRead(): readonly RowsExpression[] {
    return this.#linked.rowsLinkedBy(this.object);
  }

  /**
   * why: the blobs of what a link that rows are compared with leads to are not gathered here, as rows are
   * declared with that link alone, and nothing at hand holds what it leads to.
   */
  get blobs(): Uint8Array[] {
    const blobs = [...blobsOf(this.object), ...this.#linked.blobsLinkedBy(this.object)];
    return [...new Map(blobs.map((bytes) => [linkOf(bytes), bytes])).values()];
  }

  abstract rowsLinkedAt(field: string): RowsExpression | undefined;

  get rowsKeptOf(): RowsExpression | undefined {
    return undefined;
  }

  /**
   * why: told by the kind of the rows and not by the rows `row` links to, as the rows unnested of an array
   * link to a row under `row` and hold an index, which is the place of an item in that array alone.
   */
  get ordering(): RowsOrderedBy | undefined {
    return undefined;
  }
}
