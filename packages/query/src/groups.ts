import { type SchemaObject, typeNameOf, type ValueMap } from "@estoc/object";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { KeptRows } from "./kept-rows.ts";
import { comparedTypes, fieldOf } from "./row-fields.ts";

/**
 * why: what is given of each group is told once, of rows that stand for those of any one group. So a
 * group is the rows that hold one value under the field, and no object of its own.
 */
class RowsOfGroup<F extends ValueMap = ValueMap> extends KeptRows<F> {
  readonly of = "rowsOfGroup";
  readonly field: string;

  constructor(rows: RowsExpression<F>, field: string) {
    super(rows);
    this.field = field;
  }
}

/**
 * must: tell the rows of `group` within `rows` by the object it is and not by what it holds, as two
 * groupings that are declared alike each have rows of their own.
 */
class RowsOfEachGroup<F extends ValueMap = ValueMap> extends DeclaredRows<F> {
  readonly of = "rowsOfEachGroup";
  readonly group: RowsOfGroup;
  readonly rows: RowsExpression;
  readonly rowSchema: SchemaObject<F>;

  constructor(group: RowsOfGroup, rows: RowsExpression<F>) {
    super([rows]);
    this.group = group;
    this.rows = rows;
    this.rowSchema = rows.rowSchema;
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export type { RowsOfEachGroup, RowsOfGroup };

function requireKeyAt(rowSchema: SchemaObject, name: string): void {
  const field = fieldOf(rowSchema, name);
  // why: a group is the rows that hold one value, so its key is a value that rows are compared with.
  if (field.optional === true || !comparedTypes.includes(typeNameOf(field)))
    throw new Error(
      `a row of ${rowSchema.title} may hold no link, string, integer or boolean under ${name}, which rows are grouped by`,
    );
}

/**
 * why: the rows of a group are made here for each call, so those of one grouping stand in what is given
 * of that grouping alone.
 */
export function rowsOfEachGroup<F extends ValueMap, G extends ValueMap>(
  rows: RowsExpression<F>,
  field: string,
  rowsGivenOf: (group: RowsOfGroup<F>) => RowsExpression<G>,
): RowsOfEachGroup<G> {
  requireKeyAt(rows.rowSchema, field);
  const group = new RowsOfGroup(rows, field);
  return new RowsOfEachGroup(group, rowsGivenOf(group));
}
