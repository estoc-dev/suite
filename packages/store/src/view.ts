import type { Reader, ValueMap } from "@estoc/object";
import type { UniformCollection } from "./collection.ts";
import type { Store } from "./store.ts";

export interface View<F extends ValueMap, V> {
  readonly index: UniformCollection<F>;
  /**
   * `reader` is what `rows` are read of. A row may link to what it does not hold: a row of an
   * index or a blob of the schema of one, which are not written to it.
   */
  read(rows: UniformCollection<F>, reader: Reader): V;
}

/**
 * Later writes do not change the rows the value is worked out from; it takes them in when viewed
 * again.
 */
export async function view<F extends ValueMap, V>(store: Store, view: View<F, V>): Promise<Awaited<V>> {
  return await view.read(view.index.boundTo(await store.snapshot()), store);
}
