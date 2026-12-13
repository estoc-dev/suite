import {
  encodeObject,
  type LinkValue,
  type SchemaObject,
  setOf,
  type TypedObject,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, integer, link, schema, set, string } from "@estoc/schema";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { kindOf, LinkedObjects, linkTo } from "./linked-objects.ts";
import { type Members, membersCommonTo, rowSchemaOf } from "./members.ts";
import type { RowsOrderedBy } from "./ordering.ts";
import { fieldOf } from "./row-fields.ts";
import { type ComparedValue, comparedTypes, type ValueObject, valueObjectOf, valueSchemas } from "./value-objects.ts";

export abstract class KeptRows<D extends ValueMap & { readonly rows: LinkValue<unknown> }> extends DeclaredRows<D> {
  readonly rows: RowsExpression;
  readonly members: Members;

  constructor(object: TypedObject<D>, linked: LinkedObjects, rows: RowsExpression) {
    super(object, linked);
    this.rows = rows;
    this.members = rows.members;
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

  constructor(rows: RowsExpression, field: string, value: ValueObject) {
    super(
      encodeObject(rowsWhereKind, { rows: linkTo(rows.object), field, value: linkTo(value.object) }),
      new LinkedObjects([rows], [value.object]),
      rows,
    );
    this.value = value;
    requireFieldComparedWith(rowSchemaOf(this.members), field, value);
  }
}

const rowsUnionKind = schema("Rows Union", { rows: set(link()) });

class RowsUnion extends DeclaredRows<DataOf<typeof rowsUnionKind>> {
  readonly of = "rowsUnion";
  readonly rows: readonly [RowsExpression, ...RowsExpression[]];
  readonly members: Members;

  constructor(rows: readonly RowsExpression[]) {
    const object = encodeObject(rowsUnionKind, { rows: setOf(rows.map((each) => linkTo(each.object))) });
    const linked = new LinkedObjects(rows);
    super(object, linked);
    const [first, ...others] = object.data.rows.map((each) => linked.rowsAt(each));
    if (first === undefined) throw new Error("a union is of rows put together, and no rows are told here");
    this.rows = [first, ...others];
    const members = membersCommonTo([first.members, ...others.map((each) => each.members)]);
    if (members === undefined)
      throw new Error("the rows in a union are of one schema, and some of these are of another");
    this.members = members;
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    const [first, ...others] = this.rows.map((rows) => rows.rowsLinkedAt(field));
    if (first === undefined) return undefined;
    const othersTold = others.filter((each): each is RowsExpression => each !== undefined);
    if (othersTold.length !== others.length) return undefined;
    const members = membersCommonTo([first.members, ...othersTold.map((each) => each.members)]);
    return members === undefined ? undefined : rowsUnion([first, ...othersTold]);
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

  constructor(rows: RowsExpression, field: string, start: number, end: number) {
    super(
      encodeObject(rowsWithinKind, { rows: linkTo(rows.object), field, start, end }),
      new LinkedObjects([rows]),
      rows,
    );
    requireIntegerAt(rowSchemaOf(this.members), field);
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

  constructor(rows: RowsExpression, field: string, boundField: string) {
    super(
      encodeObject(rowsAtMostKind, { rows: linkTo(rows.object), field, boundField }),
      new LinkedObjects([rows]),
      rows,
    );
    requireFieldsOfOneType(rowSchemaOf(this.members), field, boundField);
  }
}

function requireOptionalAt(rowSchema: SchemaObject, name: string): void {
  if (fieldOf(rowSchema, name).optional !== true)
    throw new Error(`each row of ${rowSchema.title} holds a value under ${name}, so none lacks one`);
}

const rowsLackingKind = schema("Rows Lacking", { rows: link(), field: string() });

class RowsLacking extends KeptRows<DataOf<typeof rowsLackingKind>> {
  readonly of = "rowsLacking";

  constructor(rows: RowsExpression, field: string) {
    super(encodeObject(rowsLackingKind, { rows: linkTo(rows.object), field }), new LinkedObjects([rows]), rows);
    requireOptionalAt(rowSchemaOf(this.members), field);
  }
}

export type { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin };

export const kindsOfKeptRows = {
  rowsWhere: kindOf(
    rowsWhereKind,
    ({ data }, linked) =>
      new RowsWhere(linked.rowsAt(data.rows), data.field, linked.variantAt(data.value, valueSchemas)),
    Object.values(valueSchemas),
  ),
  rowsUnion: kindOf(rowsUnionKind, ({ data }, linked) => new RowsUnion(data.rows.map((rows) => linked.rowsAt(rows)))),
  rowsWithin: kindOf(
    rowsWithinKind,
    ({ data }, linked) => new RowsWithin(linked.rowsAt(data.rows), data.field, data.start, data.end),
  ),
  rowsAtMost: kindOf(
    rowsAtMostKind,
    ({ data }, linked) => new RowsAtMost(linked.rowsAt(data.rows), data.field, data.boundField),
  ),
  rowsLacking: kindOf(rowsLackingKind, ({ data }, linked) => new RowsLacking(linked.rowsAt(data.rows), data.field)),
};

export const rowsWhere = (rows: RowsExpression, field: string, value: ComparedValue): RowsWhere =>
  new RowsWhere(rows, field, valueObjectOf(value));

export const rowsUnion = (rows: readonly [RowsExpression, ...RowsExpression[]]): RowsUnion => new RowsUnion(rows);

export const rowsWithin = (rows: RowsExpression, field: string, start: number, end: number): RowsWithin =>
  new RowsWithin(rows, field, start, end);

export const rowsAtMost = (rows: RowsExpression, field: string, boundField: string): RowsAtMost =>
  new RowsAtMost(rows, field, boundField);

export const rowsLacking = (rows: RowsExpression, field: string): RowsLacking => new RowsLacking(rows, field);
