import type { EncodedObject, ValueMap } from "@estoc/object";
import type { Snapshot } from "@estoc/store";
import type { Stretch } from "@estoc/store/sqlite";
import type { Rows } from "./rows.ts";

export interface Queryable {
  rowsOf<F extends ValueMap, N extends keyof F & string>(
    snapshot: Snapshot,
    rows: Rows<F>,
    by: readonly N[],
    stretch?: Stretch,
  ): Promise<EncodedObject<F>[]>;

  rowCountOf<F extends ValueMap>(snapshot: Snapshot, rows: Rows<F>): Promise<number>;
}
