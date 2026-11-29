import type { EncodedObject, ValueMap } from "@estoc/object";
import { type Collection, derivationOfRows, type FieldNames, UniformCollection } from "./collection.ts";
import type { DerivedObjects } from "./derived-objects.ts";
import { rowsSortedBy } from "./sorted-rows.ts";

/**
 * - The rows that one scan gave of a uniform collection, as one whose members are written down:
 *   these are its rows whenever it is scanned, whatever was written since. So a selection of them,
 *   as `rowsWhere` makes one, gives of these rows alone.
 * - A scan of what is made of them reads each row with its closure. The row, the rows that what
 *   was scanned reads and the schemas of those rows are taken from here. Any other blob is taken
 *   from those that the scan is over, so a scan over blobs that leave one out throws.
 * - Going through them gives each row once. The order they come in is no part of what a scan gives,
 *   and `orderedBy` is how to ask for one.
 */
export class Rows<F extends ValueMap> extends UniformCollection<F> implements AsyncIterable<EncodedObject<F>> {
  readonly #objects: DerivedObjects<F>;

  constructor(objects: DerivedObjects<F>) {
    super(derivationOfRows(objects, objects.rowSchema));
    this.#objects = objects;
  }

  async *orderedBy(...by: FieldNames<F>): AsyncIterable<EncodedObject<F>> {
    yield* rowsSortedBy(this.#objects.objects, by, this.#objects.rowSchema);
  }

  /** The results of the collection scanned that gave these rows, as they were at the scan. */
  override get results(): Collection {
    return this.#objects.results;
  }

  /**
   * How many blobs the store held when the rows were read. A store only grows and the rows come of
   * the blobs held alone, so the rows of the same collection read while it holds as many are these. Of a
   * collection it is how many members it has, which is the same at every scan.
   */
  get blobCount(): number {
    return this.#objects.blobCount;
  }

  async *[Symbol.asyncIterator](): AsyncIterator<EncodedObject<F>> {
    yield* this.#objects.objects;
  }
}
