import {
  encodeObject,
  isInteger,
  type SchemaObject,
  setOf,
  type TypedObject,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, integer, link, schema, set, string } from "@estoc/schema";
import { type Blobs, type ClassOf, collectionLike, isRows, Objects, Rows } from "./collection.ts";
import { DeclaredRows, KeptRows } from "./declared-rows.ts";
import type { RowsOfGroup } from "./groups.ts";
import { kindOf } from "./linked-objects.ts";
import { inSetOrder, type LinkedValue, linkedValueOf, linkTo } from "./linked-values.ts";
import { fieldOf } from "./row-fields.ts";
import { type ComparedValue, comparedTypes, type ValueObject, valueObjectOf, valueSchemas } from "./value-objects.ts";

function requireFieldComparedWith(rowSchema: SchemaObject, name: string, value: ValueObject): void {
  const type = typeNameOf(fieldOf(rowSchema, name));
  const refuse = (reason: string): never => {
    throw new Error(`a row of ${rowSchema.title} holds ${type} under ${name}, and ${reason}`);
  };
  if (!comparedTypes.includes(type)) refuse("what is compared is a link, a string, an integer or a boolean");
  if (value.of !== type) refuse("the value given is not one");
}

const rowsWhereKind = schema("Rows Where", { rows: link(), field: string(), value: link() });

class RowsWhere<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof rowsWhereKind>, F> {
  readonly of = "rowsWhere";
  readonly field: string;
  readonly value: ValueObject;
  readonly object: TypedObject<DataOf<typeof rowsWhereKind>>;

  constructor(rows: Rows<F>, field: string, value: ValueObject) {
    requireFieldComparedWith(rows.rowSchema, field, value);
    super(rows);
    this.field = field;
    this.value = value;
    this.object = encodeObject(rowsWhereKind, {
      rows: linkTo(rows.expression.object),
      field,
      value: linkTo(value.object),
    });
  }

  protected override get linkedValues(): readonly LinkedValue[] {
    return [this.rows.expression, linkedValueOf(this.value.object)];
  }
}

const rowsUnionKind = schema("Rows Union", { rows: set(link()) });

class RowsUnion extends DeclaredRows<DataOf<typeof rowsUnionKind>> {
  readonly of = "rowsUnion";
  readonly rows: readonly [Blobs, ...Blobs[]];
  readonly object: TypedObject<DataOf<typeof rowsUnionKind>>;

  constructor(rows: readonly Blobs[]) {
    const [first, ...others] = inSetOrder(rows, (each) => each.expression.object.link);
    if (first === undefined) throw new Error("a union is of rows put together, and no rows are told here");
    super();
    this.rows = [first, ...others];
    this.object = encodeObject(rowsUnionKind, { rows: setOf(this.rows.map((each) => linkTo(each.expression.object))) });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return this.rows.map((each) => each.expression);
  }

  get collectionDependencies(): readonly Blobs[] {
    return this.rows;
  }

  rowsLinkedAt(field: string): Blobs | undefined {
    const [first, ...others] = this.rows.map((rows) => rows.expression.rowsLinkedAt(field));
    if (first === undefined) return undefined;
    const othersTold = others.filter((each): each is Blobs => each !== undefined);
    if (othersTold.length !== others.length) return undefined;
    return widestAmong([first, ...othersTold]) === undefined
      ? undefined
      : collectionPutTogether([first, ...othersTold]);
  }
}

/**
 * why: rows of two schemas are not taken for objects, as a collection typed as rows of any schema holds both,
 * and its fields would be read as those of one.
 */
function widestAmong(collections: readonly [Blobs, ...Blobs[]]): Blobs | undefined {
  const widest = collections.find((each) => !(each instanceof Objects)) ?? collections.find((each) => !isRows(each));
  if (widest !== undefined) return widest;
  const schemas = new Set(collections.map((each) => (isRows(each) ? each.rowSchema.link : undefined)));
  return schemas.size === 1 ? collections[0] : undefined;
}

function collectionPutTogether(rows: readonly Blobs[]): Blobs {
  const expression = new RowsUnion(rows);
  const widest = widestAmong(expression.rows);
  if (widest === undefined) throw new Error("the rows in a union are of one schema, and some of these are of another");
  return collectionLike(widest, expression);
}

function requireIntegerAt(rowSchema: SchemaObject, name: string): void {
  const field = fieldOf(rowSchema, name);
  if (field.type !== "integer" || field.optional === true)
    throw new Error(`a row of ${rowSchema.title} may hold no integer under ${name}`);
}

const rowsWithinKind = schema("Rows Within", { rows: link(), field: string(), start: integer(), end: integer() });

class RowsWithin<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof rowsWithinKind>, F> {
  readonly of = "rowsWithin";
  readonly field: string;
  readonly start: number;
  readonly end: number;
  readonly object: TypedObject<DataOf<typeof rowsWithinKind>>;

  constructor(rows: Rows<F>, field: string, start: number, end: number) {
    requireIntegerAt(rows.rowSchema, field);
    if (!isInteger(start) || !isInteger(end))
      throw new Error(`rows are kept within integers of magnitude up to 2^53 - 1, and ${start} and ${end} are told`);
    super(rows);
    this.field = field;
    this.start = start;
    this.end = end;
    this.object = encodeObject(rowsWithinKind, { rows: linkTo(rows.expression.object), field, start, end });
  }
}

function requireFieldsOfOneType(rowSchema: SchemaObject, field: string, boundField: string): void {
  const [type, boundType] = [typeNameOf(fieldOf(rowSchema, field)), typeNameOf(fieldOf(rowSchema, boundField))];
  if (type !== boundType)
    throw new Error(
      `a row of ${rowSchema.title} holds ${type} under ${field} and ${boundType} under ${boundField}, and a field is compared with one that holds the same type`,
    );
}

const rowsAtMostKind = schema("Rows At Most", { rows: link(), field: string(), boundField: string() });

/**
 * - must: the queryable compares the two values in the order that `ascending` puts rows in, so a row is
 *   kept where the value under `field` comes no later than that under `boundField`.
 * - why: a row that leaves either field out is not kept, whatever place an order gives it, as a value
 *   left out comes before or after no other.
 */
class RowsAtMost<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof rowsAtMostKind>, F> {
  readonly of = "rowsAtMost";
  readonly field: string;
  readonly boundField: string;
  readonly object: TypedObject<DataOf<typeof rowsAtMostKind>>;

  constructor(rows: Rows<F>, field: string, boundField: string) {
    requireFieldsOfOneType(rows.rowSchema, field, boundField);
    super(rows);
    this.field = field;
    this.boundField = boundField;
    this.object = encodeObject(rowsAtMostKind, { rows: linkTo(rows.expression.object), field, boundField });
  }
}

function requireOptionalAt(rowSchema: SchemaObject, name: string): void {
  if (fieldOf(rowSchema, name).optional !== true)
    throw new Error(`each row of ${rowSchema.title} holds a value under ${name}, so none lacks one`);
}

const rowsLackingKind = schema("Rows Lacking", { rows: link(), field: string() });

class RowsLacking<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof rowsLackingKind>, F> {
  readonly of = "rowsLacking";
  readonly field: string;
  readonly object: TypedObject<DataOf<typeof rowsLackingKind>>;

  constructor(rows: Rows<F>, field: string) {
    requireOptionalAt(rows.rowSchema, field);
    super(rows);
    this.field = field;
    this.object = encodeObject(rowsLackingKind, { rows: linkTo(rows.expression.object), field });
  }
}

export type { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin };

type RowsKept<F extends ValueMap> = RowsWhere<F> | RowsWithin<F> | RowsAtMost<F> | RowsLacking<F> | RowsOfGroup<F>;

export const rowsKeptBy = <F extends ValueMap>(expression: RowsKept<F>): Rows<F> =>
  new Rows(expression, expression.rows.rowSchema);

export const kindsOfKeptRows = {
  rowsWhere: kindOf(
    rowsWhereKind,
    ({ data }, linked) =>
      rowsKeptBy(new RowsWhere(linked.rowsAt(data.rows), data.field, linked.variantAt(data.value, valueSchemas))),
    Object.values(valueSchemas),
  ),
  rowsUnion: kindOf(rowsUnionKind, ({ data }, linked) =>
    collectionPutTogether(data.rows.map((rows) => linked.collectionAt(rows))),
  ),
  rowsWithin: kindOf(rowsWithinKind, ({ data }, linked) =>
    rowsKeptBy(new RowsWithin(linked.rowsAt(data.rows), data.field, data.start, data.end)),
  ),
  rowsAtMost: kindOf(rowsAtMostKind, ({ data }, linked) =>
    rowsKeptBy(new RowsAtMost(linked.rowsAt(data.rows), data.field, data.boundField)),
  ),
  rowsLacking: kindOf(rowsLackingKind, ({ data }, linked) =>
    rowsKeptBy(new RowsLacking(linked.rowsAt(data.rows), data.field)),
  ),
};

export const rowsWhere = <F extends ValueMap>(rows: Rows<F>, field: string, value: ComparedValue): Rows<F> =>
  rowsKeptBy(new RowsWhere(rows, field, valueObjectOf(value)));

export const rowsUnion = <C extends Blobs>(rows: readonly [C, ...C[]]): ClassOf<C> =>
  // why: each collection put together is of the class of `C` or narrower, and so is the class common to them,
  // which the types do not work out.
  collectionPutTogether(rows) as ClassOf<C>;

export const rowsWithin = <F extends ValueMap>(rows: Rows<F>, field: string, start: number, end: number): Rows<F> =>
  rowsKeptBy(new RowsWithin(rows, field, start, end));

export const rowsAtMost = <F extends ValueMap>(rows: Rows<F>, field: string, boundField: string): Rows<F> =>
  rowsKeptBy(new RowsAtMost(rows, field, boundField));

export const rowsLacking = <F extends ValueMap>(rows: Rows<F>, field: string): Rows<F> =>
  rowsKeptBy(new RowsLacking(rows, field));
