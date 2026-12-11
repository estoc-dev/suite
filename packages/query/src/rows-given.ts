import type { Schema, ValueMap } from "@estoc/object";

export interface RowsGiven<F extends ValueMap = ValueMap> {
  readonly rowSchema: Schema<F>;
}
