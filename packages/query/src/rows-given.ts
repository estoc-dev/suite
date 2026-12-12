import type { FieldSchema, ValueMap } from "@estoc/object";

export interface RowsGiven<F extends ValueMap = ValueMap> {
  readonly rowSchema: FieldSchema<F>;
}
