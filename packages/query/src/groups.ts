import { type SchemaObject, typeNameOf, type ValueMap } from "@estoc/object";
import { comparedTypes, fieldOf } from "./row-fields.ts";
import type { RowsGiven } from "./rows-given.ts";

/**
 * why: what is given of each group is told once, of rows that stand for those of any one group. So a
 * group is the rows that hold one value under the field, and no object of its own.
 */
export interface RowsOfGroup<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOfGroup";
  readonly rows: R;
  readonly field: string;
}

/**
 * must: tell the rows of `group` within `rows` by the object it is and not by what it holds, as two
 * groupings that are declared alike each have rows of their own.
 */
export interface RowsOfEachGroup<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOfEachGroup";
  readonly group: RowsOfGroup<R>;
  readonly rows: R;
}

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
export function rowsOfEachGroup<R extends RowsGiven, F extends ValueMap, G extends ValueMap>(
  rows: R & RowsGiven<F>,
  field: string,
  rowsGivenOf: (group: RowsOfGroup<R, F>) => R & RowsGiven<G>,
): RowsOfEachGroup<R, G> {
  requireKeyAt(rows.rowSchema, field);
  const group: RowsOfGroup<R, F> = { of: "rowsOfGroup", rows, rowSchema: rows.rowSchema, field };
  const given = rowsGivenOf(group);
  return { of: "rowsOfEachGroup", rowSchema: given.rowSchema, group, rows: given };
}
