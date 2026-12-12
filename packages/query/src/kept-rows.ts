import { hasLoneSurrogate, isInteger, LinkValue, type SchemaObject, typeNameOf, type ValueMap } from "@estoc/object";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import type { RowsOrderedBy } from "./ordering.ts";
import { type ComparedValue, comparedTypes, fieldOf } from "./row-fields.ts";

export abstract class KeptRows<F extends ValueMap = ValueMap> extends DeclaredRows<F> {
  readonly rows: RowsExpression;
  readonly rowSchema: SchemaObject<F>;

  constructor(rows: RowsExpression<F>) {
    super([rows]);
    this.rows = rows;
    this.rowSchema = rows.rowSchema;
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    return this.rows.rowsLinkedAt(field);
  }

  override get rowsKeptOf(): RowsExpression {
    return this.rows;
  }

  override get ordering(): RowsOrderedBy | undefined {
    return this.rows.ordering;
  }
}

class RowsWhere<F extends ValueMap = ValueMap> extends KeptRows<F> {
  readonly of = "rowsWhere";
  readonly field: string;
  readonly value: ComparedValue;

  constructor(rows: RowsExpression<F>, field: string, value: ComparedValue) {
    super(rows);
    this.field = field;
    this.value = value;
  }
}

class RowsUnion<F extends ValueMap = ValueMap> extends DeclaredRows<F> {
  readonly of = "rowsUnion";
  readonly rows: readonly [RowsExpression, ...RowsExpression[]];
  readonly rowSchema: SchemaObject<F>;

  constructor(rows: readonly [RowsExpression<F>, ...RowsExpression<F>[]]) {
    super(rows);
    this.rows = rows;
    this.rowSchema = rows[0].rowSchema;
  }

  /**
   * why: rows put together link to those that each of them links to, put together as well, which one union
   * holds only where they are of one schema.
   */
  rowsLinkedAt(field: string): RowsExpression | undefined {
    const [first, ...others] = this.rows.map((rows) => rows.rowsLinkedAt(field));
    if (first === undefined) return undefined;
    const othersOfOneSchema = others.filter(
      (each): each is RowsExpression => each?.rowSchema.link === first.rowSchema.link,
    );
    return othersOfOneSchema.length === others.length ? rowsUnion([first, ...othersOfOneSchema]) : undefined;
  }
}

class RowsWithin<F extends ValueMap = ValueMap> extends KeptRows<F> {
  readonly of = "rowsWithin";
  readonly field: string;
  readonly start: number;
  readonly end: number;

  constructor(rows: RowsExpression<F>, field: string, start: number, end: number) {
    super(rows);
    this.field = field;
    this.start = start;
    this.end = end;
  }
}

/**
 * - must: the queryable compares the two values in the order that `ascending` puts rows in, so a row is
 *   kept where the value under `field` comes no later than that under `boundField`.
 * - why: a row that leaves either field out is not kept, whatever place an order gives it, as a value
 *   left out comes before or after no other.
 */
class RowsAtMost<F extends ValueMap = ValueMap> extends KeptRows<F> {
  readonly of = "rowsAtMost";
  readonly field: string;
  readonly boundField: string;

  constructor(rows: RowsExpression<F>, field: string, boundField: string) {
    super(rows);
    this.field = field;
    this.boundField = boundField;
  }
}

class RowsLacking<F extends ValueMap = ValueMap> extends KeptRows<F> {
  readonly of = "rowsLacking";
  readonly field: string;

  constructor(rows: RowsExpression<F>, field: string) {
    super(rows);
    this.field = field;
  }
}

export type { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin };

const comparedTypeOf = (value: ComparedValue): string =>
  value instanceof LinkValue ? "link" : typeof value === "number" ? "integer" : typeof value;

function requireFieldComparedWith(rowSchema: SchemaObject, name: string, value: ComparedValue): void {
  const type = typeNameOf(fieldOf(rowSchema, name));
  const refuse = (reason: string): never => {
    throw new Error(`a row of ${rowSchema.title} holds ${type} under ${name}, and ${reason}`);
  };
  if (!comparedTypes.includes(type)) refuse("what is compared is a link, a string, an integer or a boolean");
  if (comparedTypeOf(value) !== type) refuse("the value given is not one");
  if (typeof value === "number" && !isInteger(value)) refuse("the value given is a number that no object holds");
  if (typeof value === "string" && hasLoneSurrogate(value))
    refuse("the value given holds a lone surrogate, which no string of an object does");
}

function requireIntegerAt(rowSchema: SchemaObject, name: string): void {
  const field = fieldOf(rowSchema, name);
  if (field.type !== "integer" || field.optional === true)
    throw new Error(`a row of ${rowSchema.title} may hold no integer under ${name}`);
}

function requireFieldsOfOneType(rowSchema: SchemaObject, field: string, boundField: string): void {
  const [type, boundType] = [typeNameOf(fieldOf(rowSchema, field)), typeNameOf(fieldOf(rowSchema, boundField))];
  if (type !== boundType)
    throw new Error(
      `a row of ${rowSchema.title} holds ${type} under ${field} and ${boundType} under ${boundField}, and a field is compared with one that holds the same type`,
    );
}

function requireOptionalAt(rowSchema: SchemaObject, name: string): void {
  if (fieldOf(rowSchema, name).optional !== true)
    throw new Error(`each row of ${rowSchema.title} holds a value under ${name}, so none lacks one`);
}

export function rowsWhere<F extends ValueMap>(
  rows: RowsExpression<F>,
  field: string,
  value: ComparedValue,
): RowsWhere<F> {
  requireFieldComparedWith(rows.rowSchema, field, value);
  return new RowsWhere(rows, field, value);
}

export function rowsUnion<F extends ValueMap>(
  rows: readonly [RowsExpression<F>, ...RowsExpression<F>[]],
): RowsUnion<F> {
  const [{ rowSchema }] = rows;
  // why: the compiler takes two schemas whose fields fit each other as one.
  if (rows.some((each) => each.rowSchema.link !== rowSchema.link))
    throw new Error("the rows in a union are of one schema, and some of these are of another");
  return new RowsUnion(rows);
}

export function rowsWithin<F extends ValueMap>(
  rows: RowsExpression<F>,
  field: string,
  start: number,
  end: number,
): RowsWithin<F> {
  requireIntegerAt(rows.rowSchema, field);
  for (const bound of [start, end])
    if (!isInteger(bound))
      throw new Error(`a range is from one integer to another, and ${bound} is none an object holds`);
  return new RowsWithin(rows, field, start, end);
}

export function rowsAtMost<F extends ValueMap>(
  rows: RowsExpression<F>,
  field: string,
  boundField: string,
): RowsAtMost<F> {
  requireFieldsOfOneType(rows.rowSchema, field, boundField);
  return new RowsAtMost(rows, field, boundField);
}

export function rowsLacking<F extends ValueMap>(rows: RowsExpression<F>, field: string): RowsLacking<F> {
  requireOptionalAt(rows.rowSchema, field);
  return new RowsLacking(rows, field);
}
