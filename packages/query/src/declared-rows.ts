import { type Bytes, blobsOf, type TypedObject, type ValueMap } from "@estoc/object";
import type { RowsExpression } from "./expression.ts";
import type { LinkedObjects } from "./linked-objects.ts";
import type { Members } from "./members.ts";
import type { RowsOrderedBy } from "./ordering.ts";

/**
 * - why: a private field, and the class of each kind exported as a type alone, so the compiler takes no
 *   object written out for rows declared.
 * - why: made of the object that declares them and of what its links lead to, and of nothing else, so rows
 *   hold what their object tells alone. The class of each kind holds each field that the object names to
 *   the rows it links to, and a queryable reads them without checking them again.
 */
export abstract class DeclaredRows<D extends ValueMap = ValueMap> {
  abstract readonly of: string;
  abstract readonly members: Members;
  readonly object: TypedObject<D>;
  readonly #linked: LinkedObjects;

  constructor(object: TypedObject<D>, linked: LinkedObjects) {
    this.object = object;
    this.#linked = linked;
  }

  get rowsRead(): readonly RowsExpression[] {
    return this.#linked.rowsLinkedBy(this.object);
  }

  /**
   * why: rows are declared with a link they are compared with as that link alone, so what it leads to is
   * not gathered by way of it.
   */
  get blobs(): Bytes<unknown>[] {
    const blobs = [...blobsOf(this.object), ...this.#linked.blobsLinkedBy(this.object)];
    return [...new Map(blobs.map((blob) => [blob.link, blob])).values()];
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
