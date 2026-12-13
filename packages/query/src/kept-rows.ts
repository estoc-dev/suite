import {
  type EncodedObject,
  encodeObject,
  type LinkValue,
  type SchemaObject,
  setOf,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, integer, link, schema, set, string } from "@estoc/schema";
import { DeclaredRows, kindOfRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { LinkedObjects, linkTo } from "./linked-objects.ts";
import type { RowsOrderedBy } from "./ordering.ts";
import { fieldOf } from "./row-fields.ts";
import { type ComparedValue, comparedTypes, type ValueObject, valueObjectOf, valueSchemas } from "./value-objects.ts";

export abstract class KeptRows<D extends ValueMap & { readonly rows: LinkValue<unknown> }> extends DeclaredRows<D> {
  readonly rows: RowsExpression;
  readonly rowSchema: SchemaObject;

  constructor(object: EncodedObject<D>, linked: LinkedObjects) {
    super(object, linked);
    this.rows = linked.rowsAt(object.data.rows);
    this.rowSchema = this.rows.rowSchema;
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

function requireFieldComparedWith(rowSchema: SchemaObject, name: string, value: ValueObject): void {
  const type = typeNameOf(fieldOf(rowSchema, name));
  const refuse = (reason: string): never => {
    throw new Error(`a row of ${rowSchema.title} holds ${type} under ${name}, and ${reason}`);
  };
  if (!comparedTypes.includes(type)) refuse("what is compared is a link, a string, an integer or a boolean");
  if (value.of !== type) refuse("the value given is not one");
}

const rowsWhereKind = schema("Rows Where", { rows: link(), field: string(), value: link() });

class RowsWhere extends KeptRows<DataOf<typeof rowsWhereKind>> {
  readonly of = "rowsWhere";
  readonly value: ValueObject;

  constructor(object: EncodedObject<DataOf<typeof rowsWhereKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.value = linked.variantAt(object.data.value, valueSchemas);
    requireFieldComparedWith(this.rowSchema, object.data.field, this.value);
  }
}

const rowsUnionKind = schema("Rows Union", { rows: set(link()) });

class RowsUnion extends DeclaredRows<DataOf<typeof rowsUnionKind>> {
  readonly of = "rowsUnion";
  readonly rows: readonly [RowsExpression, ...RowsExpression[]];
  readonly rowSchema: SchemaObject;

  constructor(object: EncodedObject<DataOf<typeof rowsUnionKind>>, linked: LinkedObjects) {
    super(object, linked);
    const [first, ...others] = object.data.rows.map((rows) => linked.rowsAt(rows));
    if (first === undefined) throw new Error("a union is of rows put together, and no rows are told here");
    if (others.some((each) => each.rowSchema.link !== first.rowSchema.link))
      throw new Error("the rows in a union are of one schema, and some of these are of another");
    this.rows = [first, ...others];
    this.rowSchema = first.rowSchema;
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

function requireIntegerAt(rowSchema: SchemaObject, name: string): void {
  const field = fieldOf(rowSchema, name);
  if (field.type !== "integer" || field.optional === true)
    throw new Error(`a row of ${rowSchema.title} may hold no integer under ${name}`);
}

const rowsWithinKind = schema("Rows Within", { rows: link(), field: string(), start: integer(), end: integer() });

class RowsWithin extends KeptRows<DataOf<typeof rowsWithinKind>> {
  readonly of = "rowsWithin";

  constructor(object: EncodedObject<DataOf<typeof rowsWithinKind>>, linked: LinkedObjects) {
    super(object, linked);
    requireIntegerAt(this.rowSchema, object.data.field);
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
class RowsAtMost extends KeptRows<DataOf<typeof rowsAtMostKind>> {
  readonly of = "rowsAtMost";

  constructor(object: EncodedObject<DataOf<typeof rowsAtMostKind>>, linked: LinkedObjects) {
    super(object, linked);
    requireFieldsOfOneType(this.rowSchema, object.data.field, object.data.boundField);
  }
}

function requireOptionalAt(rowSchema: SchemaObject, name: string): void {
  if (fieldOf(rowSchema, name).optional !== true)
    throw new Error(`each row of ${rowSchema.title} holds a value under ${name}, so none lacks one`);
}

const rowsLackingKind = schema("Rows Lacking", { rows: link(), field: string() });

class RowsLacking extends KeptRows<DataOf<typeof rowsLackingKind>> {
  readonly of = "rowsLacking";

  constructor(object: EncodedObject<DataOf<typeof rowsLackingKind>>, linked: LinkedObjects) {
    super(object, linked);
    requireOptionalAt(this.rowSchema, object.data.field);
  }
}

export type { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin };

export const kindsOfKeptRows = {
  rowsWhere: kindOfRows(rowsWhereKind, RowsWhere, Object.values(valueSchemas)),
  rowsUnion: kindOfRows(rowsUnionKind, RowsUnion),
  rowsWithin: kindOfRows(rowsWithinKind, RowsWithin),
  rowsAtMost: kindOfRows(rowsAtMostKind, RowsAtMost),
  rowsLacking: kindOfRows(rowsLackingKind, RowsLacking),
};

export function rowsWhere(rows: RowsExpression, field: string, value: ComparedValue): RowsWhere {
  const valueObject = valueObjectOf(value);
  return new RowsWhere(
    encodeObject(rowsWhereKind, { rows: linkTo(rows.object), field, value: linkTo(valueObject) }),
    new LinkedObjects([rows], [valueObject]),
  );
}

export function rowsUnion(rows: readonly [RowsExpression, ...RowsExpression[]]): RowsUnion {
  return new RowsUnion(
    encodeObject(rowsUnionKind, { rows: setOf(rows.map(({ object }) => linkTo(object))) }),
    new LinkedObjects(rows),
  );
}

export function rowsWithin(rows: RowsExpression, field: string, start: number, end: number): RowsWithin {
  return new RowsWithin(
    encodeObject(rowsWithinKind, { rows: linkTo(rows.object), field, start, end }),
    new LinkedObjects([rows]),
  );
}

export function rowsAtMost(rows: RowsExpression, field: string, boundField: string): RowsAtMost {
  return new RowsAtMost(
    encodeObject(rowsAtMostKind, { rows: linkTo(rows.object), field, boundField }),
    new LinkedObjects([rows]),
  );
}

export function rowsLacking(rows: RowsExpression, field: string): RowsLacking {
  return new RowsLacking(
    encodeObject(rowsLackingKind, { rows: linkTo(rows.object), field }),
    new LinkedObjects([rows]),
  );
}
