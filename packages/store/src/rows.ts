import type { EncodedObject, ValueMap } from "@estoc/object";
import { derivationOfRows, type FieldNames, Index, type ItemFailure } from "./collection.ts";
import type { DerivedObjects } from "./derived-objects.ts";
import type { OrderedRows } from "./sorted-rows.ts";

/**
 * - The rows that one scan gave of an index, as an index whose members are written down. So what is
 *   made of them, as `rowsWhere` makes a selection, gives of these rows alone whenever it is
 *   scanned, whatever was written since.
 * - A scan of what is made of them reads each row with its closure. The row is taken from here, and
 *   what it links to from the blobs that the scan is over, so a scan over blobs that leave one of
 *   those out throws.
 * - Going through them gives each row once. The order they come in is no part of what a scan gives,
 *   and `orderedBy` is how to ask for one.
 * - The paths of the index scanned do not give the rows of this one, so it has no definition.
 */
export class Rows<F extends ValueMap> extends Index<F> implements AsyncIterable<EncodedObject<F>> {
  readonly #objects: DerivedObjects<F>;

  constructor(objects: DerivedObjects<F>) {
    super(derivationOfRows(objects, objects.rowSchema));
    this.#objects = objects;
  }

  /**
   * - Rows keep each order they are asked for, so the same order asked again sorts nothing.
   * - Those of a later scan of the store take the orders kept by then with the sort keys in them,
   *   and work out keys for the rows added alone.
   */
  orderedBy<const By extends FieldNames<F>>(...by: By): OrderedRows<F, By> {
    return this.#objects.orderedBy(...by);
  }

  /**
   * What the index, and each index it reads, failed on. These rows are short of whatever those
   * would have given, in any order and under any prefix: what failed gave no row to tell where it
   * belongs.
   */
  get failures(): readonly ItemFailure[] {
    return this.#objects.failures;
  }

  /**
   * How many blobs the store held when the rows were read. A store only grows and the rows come of
   * the blobs held alone, so the rows of the same index read while it holds as many are these. Of a
   * collection it is how many members it has, which is the same at every scan.
   */
  get blobCount(): number {
    return this.#objects.blobCount;
  }

  async *[Symbol.asyncIterator](): AsyncIterator<EncodedObject<F>> {
    yield* this.#objects.objects;
  }
}
