import type { Reader, ValueMap } from "@estoc/object";
import type { UniformCollection } from "./collection.ts";

export interface View<F extends ValueMap, V> {
  readonly index: UniformCollection<F>;
  /**
   * `reader` is what `rows` are read of. A row may link to what it does not hold: a row of an
   * index or a blob of the schema of one, which are not written to it.
   */
  read(rows: UniformCollection<F>, reader: Reader): V;
}
