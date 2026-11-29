import type { Reader, ValueMap } from "@estoc/object";
import type { UniformCollection } from "./collection.ts";
import type { Rows } from "./rows.ts";
import type { Scannable, Store } from "./store.ts";

export interface View<F extends ValueMap, V> {
  readonly index: UniformCollection<F>;
  /**
   * `reader` is what `rows` were scanned of. A row may link to what it does not hold: a row of
   * another index, which is not written to it, or a blob that is yet to be.
   */
  read(rows: Rows<F>, reader: Scannable & Reader): V;
}

/**
 * Later writes do not change the rows the value is worked out from; it takes them in when viewed
 * again.
 */
export async function view<F extends ValueMap, V>(store: Store, view: View<F, V>): Promise<Awaited<V>> {
  return await view.read(await store.scan(view.index), store);
}
