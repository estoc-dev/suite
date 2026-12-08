import { type EncodedObject, encodeObject, LinkValue, type Schema, type ValueMap } from "@estoc/object";
import { link, schema } from "@estoc/schema";

const rowsOfSchemaSchema = schema("Rows Of Schema", { rows: link<Schema>() });

export class Table<F extends ValueMap> {
  readonly definition: EncodedObject;
  readonly rowSchema: Schema<F>;

  constructor(definition: EncodedObject, rowSchema: Schema<F>) {
    this.definition = definition;
    this.rowSchema = rowSchema;
  }
}

/** why: not asked of a queryable, so a module declares the tables it reads with no store at hand. */
export const tableOf = <F extends ValueMap>(rows: Schema<F>): Table<F> =>
  new Table(encodeObject(rowsOfSchemaSchema, { rows: new LinkValue(rows.link) }), rows);
