import { hasLoneSurrogate, isInteger, LinkValue, type Schema, typeNameOf, type ValueMap } from "@estoc/object";
import { type ComparedValue, comparedTypes, fieldOf } from "./row-fields.ts";
import type { RowsGiven } from "./rows-given.ts";

export interface RowsWhere<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsWhere";
  readonly rows: R;
  readonly field: string;
  readonly value: ComparedValue;
}

export interface RowsUnion<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsUnion";
  readonly rows: readonly [R, ...R[]];
}

export interface RowsWithin<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsWithin";
  readonly rows: R;
  readonly field: string;
  readonly start: number;
  readonly end: number;
}

/**
 * - must: the queryable compares the two values in the order that `ascending` puts rows in, so a row is
 *   kept where the value under `field` comes no later than that under `boundField`.
 * - why: a row that leaves either field out is not kept, whatever place an order gives it, as a value
 *   left out comes before or after no other.
 */
export interface RowsAtMost<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsAtMost";
  readonly rows: R;
  readonly field: string;
  readonly boundField: string;
}

export interface RowsLacking<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsLacking";
  readonly rows: R;
  readonly field: string;
}

const comparedTypeOf = (value: ComparedValue): string =>
  value instanceof LinkValue ? "link" : typeof value === "number" ? "integer" : typeof value;

function requireFieldComparedWith(rowSchema: Schema, name: string, value: ComparedValue): void {
  const type = typeNameOf(fieldOf(rowSchema, name));
  const refuse = (reason: string): never => {
    throw new Error(`a row of ${rowSchema.document.title} holds ${type} under ${name}, and ${reason}`);
  };
  if (type !== "any") {
    if (!comparedTypes.includes(type)) refuse("what is compared is a link, a string, an integer or a boolean");
    if (comparedTypeOf(value) !== type) refuse("the value given is not one");
  }
  if (typeof value === "number" && !isInteger(value)) refuse("the value given is a number that no object holds");
  if (typeof value === "string" && hasLoneSurrogate(value))
    refuse("the value given holds a lone surrogate, which no string of an object does");
}

function requireIntegerAt(rowSchema: Schema, name: string): void {
  const field = fieldOf(rowSchema, name);
  if (field.type !== "integer" || field.optional === true)
    throw new Error(`a row of ${rowSchema.document.title} may hold no integer under ${name}`);
}

function requireFieldsOfOneType(rowSchema: Schema, field: string, boundField: string): void {
  const [type, boundType] = [typeNameOf(fieldOf(rowSchema, field)), typeNameOf(fieldOf(rowSchema, boundField))];
  if (type !== boundType)
    throw new Error(
      `a row of ${rowSchema.document.title} holds ${type} under ${field} and ${boundType} under ${boundField}, and a field is compared with one that holds the same type`,
    );
}

function requireOptionalAt(rowSchema: Schema, name: string): void {
  if (fieldOf(rowSchema, name).optional !== true)
    throw new Error(`each row of ${rowSchema.document.title} holds a value under ${name}, so none lacks one`);
}

export function rowsWhere<F extends ValueMap, R extends RowsGiven<F>>(
  rows: R & RowsGiven<F>,
  field: string,
  value: ComparedValue,
): RowsWhere<R, F> {
  requireFieldComparedWith(rows.rowSchema, field, value);
  return { of: "rowsWhere", rows, rowSchema: rows.rowSchema, field, value };
}

export function rowsUnion<F extends ValueMap, Rs extends readonly [RowsGiven<F>, ...RowsGiven<F>[]]>(
  rows: Rs & readonly [RowsGiven<F>, ...RowsGiven<F>[]],
): RowsUnion<Rs[number], F> {
  const [{ rowSchema }] = rows;
  // why: the compiler takes two schemas whose fields fit each other as one.
  if (rows.some((each) => each.rowSchema.link !== rowSchema.link))
    throw new Error("the rows in a union are of one schema, and some of these are of another");
  return { of: "rowsUnion", rowSchema, rows };
}

export function rowsWithin<F extends ValueMap, R extends RowsGiven<F>>(
  rows: R & RowsGiven<F>,
  field: string,
  start: number,
  end: number,
): RowsWithin<R, F> {
  requireIntegerAt(rows.rowSchema, field);
  for (const bound of [start, end])
    if (!isInteger(bound))
      throw new Error(`a range is from one integer to another, and ${bound} is none an object holds`);
  return { of: "rowsWithin", rows, rowSchema: rows.rowSchema, field, start, end };
}

export function rowsAtMost<F extends ValueMap, R extends RowsGiven<F>>(
  rows: R & RowsGiven<F>,
  field: string,
  boundField: string,
): RowsAtMost<R, F> {
  requireFieldsOfOneType(rows.rowSchema, field, boundField);
  return { of: "rowsAtMost", rows, rowSchema: rows.rowSchema, field, boundField };
}

export function rowsLacking<F extends ValueMap, R extends RowsGiven<F>>(
  rows: R & RowsGiven<F>,
  field: string,
): RowsLacking<R, F> {
  requireOptionalAt(rows.rowSchema, field);
  return { of: "rowsLacking", rows, rowSchema: rows.rowSchema, field };
}
