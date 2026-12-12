import type { SchemaObject, ValueMap } from "@estoc/object";

export interface RowsGiven<F extends ValueMap = ValueMap> {
  readonly rowSchema: SchemaObject<F>;
}

/**
 * why: a schema that the rows of every use of an operator share says that a field holds a link and not what
 * the link leads to, so the compiler is told that of each use here.
 */
export const sharedRowSchema = <S extends ValueMap, F extends S>(rowSchema: SchemaObject<S>): SchemaObject<F> =>
  rowSchema as SchemaObject<ValueMap> as SchemaObject<F>;
