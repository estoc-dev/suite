import type { SchemaObject, ValueMap } from "@estoc/object";

export interface RowsGiven<F extends ValueMap = ValueMap> {
  readonly rowSchema: SchemaObject<F>;
}
