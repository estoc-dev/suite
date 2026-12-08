import { type EncodedObject, encodeObject, LinkValue, type Schema, type ValueMap } from "@estoc/object";
import { link, schema } from "@estoc/schema";

const rowsOfSchemaSchema = schema("Rows Of Schema", { rows: link<Schema>() });

export type TakenValue = { readonly take: "field"; readonly name: string } | { readonly take: "link" };

export interface TableExpression<F extends ValueMap = ValueMap> {
  readonly of: "table";
  readonly definition: EncodedObject;
  readonly rowSchema: Schema<F>;
}

/**
 * must: one that is made names no field that the rows it reads have not, and takes a link only of
 * rows that are objects, since a statement is written from it with nothing checked again.
 */
export type RowsExpression =
  | TableExpression
  | {
      readonly of: "rowsLinked";
      readonly table: TableExpression;
      readonly linking: RowsExpression;
      readonly field: string;
    }
  | { readonly of: "rowsWhere"; readonly rows: RowsExpression; readonly field: string; readonly value: Uint8Array }
  | {
      readonly of: "rowsTaking";
      readonly rows: RowsExpression;
      readonly taken: readonly (readonly [rowField: string, taken: TakenValue])[];
    };

export interface ExpressedRows {
  readonly rowSchema: Schema;
  readonly expression: RowsExpression;
}

export const tableExpressionOf = <F extends ValueMap>(rowSchema: Schema<F>): TableExpression<F> => ({
  of: "table",
  definition: encodeObject(rowsOfSchemaSchema, { rows: new LinkValue(rowSchema.link) }),
  rowSchema,
});

/** why: asked of the expression and not of the class of the rows, since a statement is written from the expression alone. */
export const givesObjects = (expression: RowsExpression): boolean =>
  expression.of === "rowsWhere" ? givesObjects(expression.rows) : expression.of !== "rowsTaking";

export function tablesReadBy(expression: RowsExpression): TableExpression[] {
  if (expression.of === "table") return [expression];
  if (expression.of === "rowsLinked") return [expression.table, ...tablesReadBy(expression.linking)];
  return tablesReadBy(expression.rows);
}
