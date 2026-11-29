import type { EncodedObject, ValueMap } from "@estoc/object";
import { derivationOfRows, UniformCollection } from "./collection.ts";
import type { DerivedObjects } from "./derived-objects.ts";
import { rowsSortedBy } from "./sorted-rows.ts";

/**
 * The rows that one scan gave of a uniform collection, as one whose members are written down:
 * these are its rows whenever it is scanned, whatever was written since. So a selection of them,
 * as `rowsWhere` makes one, gives of these rows alone.
 */
export class Rows<F extends ValueMap> extends UniformCollection<F> {
  readonly #objects: DerivedObjects<F>;

  constructor(objects: DerivedObjects<F>) {
    super(derivationOfRows(objects, objects.rowSchema));
    this.#objects = objects;
  }

  override async *orderedBy<N extends keyof F & string>(...by: readonly N[]): AsyncIterable<EncodedObject<F>> {
    yield* rowsSortedBy(this.#objects.objects, by, this.#objects.rowSchema);
  }

  /**
   * How many blobs the store held when the rows were read. A store only grows and the rows come of
   * the blobs held alone, so the rows of the same collection read while it holds as many are these. Of a
   * collection it is how many members it has, which is the same at every scan.
   */
  override get blobCount(): number {
    return this.#objects.blobCount;
  }

  override async *[Symbol.asyncIterator](): AsyncIterator<EncodedObject<F>> {
    yield* this.#objects.objects;
  }
}
