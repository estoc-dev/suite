import type { EncodedObject, Schema, ValueMap } from "@estoc/object";
import { tableExpressionOf } from "./expression.ts";
import { ObjectRows } from "./rows.ts";

export class Table<F extends ValueMap> extends ObjectRows<F> {
  readonly definition: EncodedObject;

  constructor(rowSchema: Schema<F>) {
    const expression = tableExpressionOf(rowSchema);
    super(rowSchema, expression);
    this.definition = expression.definition;
  }
}

/** why: not asked of a queryable, so a module declares the tables it reads with no store at hand. */
export const tableOf = <F extends ValueMap>(rows: Schema<F>): Table<F> => new Table(rows);
