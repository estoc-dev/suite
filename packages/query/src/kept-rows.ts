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
import { Blobs, Objects, Rows } from "./collection.ts";
import { DeclaredRows, distinctGroupsOf } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { kindOf, LinkedObjects, linkTo, linkToCollection } from "./linked-objects.ts";
import type { RowsOrderedBy } from "./ordering.ts";
import { fieldOf } from "./row-fields.ts";
import { type ComparedValue, comparedTypes, type ValueObject, valueObjectOf, valueSchemas } from "./value-objects.ts";

abstract class KeptRows<
  D extends ValueMap & { readonly rows: LinkValue<unknown> },
  F extends ValueMap,
> extends DeclaredRows<D> {
  readonly rows: Rows<F>;

  constructor(object: TypedObject<D>, linked: LinkedObjects, rows: Rows<F>) {
    super(object, linked);
    this.rows = rows;
  }

  rowsLinkedAt(field: string): Blobs | undefined {
    return this.rows.expression.rowsLinkedAt(field);
  }

  override get rowsKeptOf(): Rows<F> {
    return this.rows;
  }

  override get ordering(): RowsOrderedBy | undefined {
    return this.rows.expression.ordering;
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

class RowsWhere<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof rowsWhereKind>, F> {
  readonly of = "rowsWhere";
  readonly given = new Rows(this, this.rows.rowSchema);
  readonly value: ValueObject;

  constructor(rows: Rows<F>, field: string, value: ValueObject) {
    super(
      encodeObject(rowsWhereKind, { rows: linkToCollection(rows), field, value: linkTo(value.object) }),
      new LinkedObjects([rows], [value.object]),
      rows,
    );
    this.value = value;
    requireFieldComparedWith(rows.rowSchema, field, value);
  }
}

/**
 * why: rows of two schemas are not taken for objects, as a collection typed as rows of any schema holds both,
 * and its fields would be read as those of one.
 */
function holdsRowsOfTwoSchemas(collections: readonly Blobs[]): boolean {
  const rows = collections.filter((each) => each instanceof Rows);
  return rows.length === collections.length && new Set(rows.map(({ rowSchema }) => rowSchema.link)).size > 1;
}

function collectionCommonTo(expression: RowsExpression, [first, ...others]: readonly [Blobs, ...Blobs[]]): Blobs {
  if (first instanceof Rows && others.every((each) => each instanceof Rows))
    return new Rows(expression, first.rowSchema);
  return [first, ...others].every((each) => each instanceof Objects) ? new Objects(expression) : new Blobs(expression);
}

const rowsUnionKind = schema("Rows Union", { rows: set(link()) });

class RowsUnion extends DeclaredRows<DataOf<typeof rowsUnionKind>> {
  readonly of = "rowsUnion";
  readonly rows: readonly [Blobs, ...Blobs[]];
  readonly given: Blobs;

  constructor(rows: readonly Blobs[]) {
    const object = encodeObject(rowsUnionKind, { rows: setOf(rows.map(linkToCollection)) });
    const linked = new LinkedObjects(rows);
    super(object, linked);
    const [first, ...others] = object.data.rows.map((each) => linked.collectionAt(each));
    if (first === undefined) throw new Error("a union is of rows put together, and no rows are told here");
    this.rows = [first, ...others];
    if (holdsRowsOfTwoSchemas(this.rows))
      throw new Error("the rows in a union are of one schema, and some of these are of another");
    this.given = collectionCommonTo(this, this.rows);
  }

  rowsLinkedAt(field: string): Blobs | undefined {
    const linked = this.rows.map(({ expression }) => expression.rowsLinkedAt(field));
    const told = linked.filter((each) => each !== undefined);
    if (told.length !== linked.length || holdsRowsOfTwoSchemas(told)) return undefined;
    return new RowsUnion(told).given;
  }
}

function requireIntegerAt(rowSchema: SchemaObject, name: string): void {
  const field = fieldOf(rowSchema, name);
  if (field.type !== "integer" || field.optional === true)
    throw new Error(`a row of ${rowSchema.title} may hold no integer under ${name}`);
}

const rowsWithinKind = schema("Rows Within", { rows: link(), field: string(), start: integer(), end: integer() });

class RowsWithin<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof rowsWithinKind>, F> {
  readonly of = "rowsWithin";
  readonly given = new Rows(this, this.rows.rowSchema);

  constructor(rows: Rows<F>, field: string, start: number, end: number) {
    super(
      encodeObject(rowsWithinKind, { rows: linkToCollection(rows), field, start, end }),
      new LinkedObjects([rows]),
      rows,
    );
    requireIntegerAt(rows.rowSchema, field);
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
  readonly given = new Rows(this, this.rows.rowSchema);

  constructor(rows: Rows<F>, field: string, boundField: string) {
    super(
      encodeObject(rowsAtMostKind, { rows: linkToCollection(rows), field, boundField }),
      new LinkedObjects([rows]),
      rows,
    );
    requireFieldsOfOneType(rows.rowSchema, field, boundField);
  }
}

function requireOptionalAt(rowSchema: SchemaObject, name: string): void {
  if (fieldOf(rowSchema, name).optional !== true)
    throw new Error(`each row of ${rowSchema.title} holds a value under ${name}, so none lacks one`);
}

const rowsLackingKind = schema("Rows Lacking", { rows: link(), field: string() });

class RowsLacking<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof rowsLackingKind>, F> {
  readonly of = "rowsLacking";
  readonly given = new Rows(this, this.rows.rowSchema);

  constructor(rows: Rows<F>, field: string) {
    super(encodeObject(rowsLackingKind, { rows: linkToCollection(rows), field }), new LinkedObjects([rows]), rows);
    requireOptionalAt(rows.rowSchema, field);
  }
}

function requireKeyAt(rowSchema: SchemaObject, name: string): void {
  const field = fieldOf(rowSchema, name);
  // why: a group is the rows that hold one value, so its key is a value that rows are compared with.
  if (field.optional === true || !comparedTypes.includes(typeNameOf(field)))
    throw new Error(
      `a row of ${rowSchema.title} may hold no link, string, integer or boolean under ${name}, which rows are grouped by`,
    );
}

const rowsOfGroupKind = schema("Rows Of Group", { rows: link(), field: string() });

/**
 * - why: the rows of a group are declared by the rows grouped and the field alone, so those declared alike
 *   are of one link. Where a grouping is given within one declared alike, the rows of a group read in the
 *   inner one are thus those of its own group.
 * - why: in the module of the rows it is a kind of and not in that of the groups, as the modules of the kinds
 *   load each other, and a class can come before the one it extends where the two are in different modules.
 */
class RowsOfGroup<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof rowsOfGroupKind>, F> {
  readonly of = "rowsOfGroup";
  readonly given = new Rows(this, this.rows.rowSchema);

  constructor(rows: Rows<F>, field: string) {
    super(encodeObject(rowsOfGroupKind, { rows: linkToCollection(rows), field }), new LinkedObjects([rows]), rows);
    requireKeyAt(rows.rowSchema, field);
  }

  override get groupsRead(): readonly RowsOfGroup[] {
    return distinctGroupsOf([...super.groupsRead, this]);
  }
}

export type { RowsAtMost, RowsLacking, RowsOfGroup, RowsUnion, RowsWhere, RowsWithin };

export const kindsOfKeptRows = {
  rowsWhere: kindOf(
    rowsWhereKind,
    ({ data }, linked) =>
      new RowsWhere(linked.rowsAt(data.rows), data.field, linked.variantAt(data.value, valueSchemas)),
    Object.values(valueSchemas),
  ),
  rowsUnion: kindOf(
    rowsUnionKind,
    ({ data }, linked) => new RowsUnion(data.rows.map((rows) => linked.collectionAt(rows))),
  ),
  rowsWithin: kindOf(
    rowsWithinKind,
    ({ data }, linked) => new RowsWithin(linked.rowsAt(data.rows), data.field, data.start, data.end),
  ),
  rowsAtMost: kindOf(
    rowsAtMostKind,
    ({ data }, linked) => new RowsAtMost(linked.rowsAt(data.rows), data.field, data.boundField),
  ),
  rowsLacking: kindOf(rowsLackingKind, ({ data }, linked) => new RowsLacking(linked.rowsAt(data.rows), data.field)),
  rowsOfGroup: kindOf(rowsOfGroupKind, ({ data }, linked) => new RowsOfGroup(linked.rowsAt(data.rows), data.field)),
};

export const rowsWhere = <F extends ValueMap>(rows: Rows<F>, field: string, value: ComparedValue): RowsWhere<F> =>
  new RowsWhere(rows, field, valueObjectOf(value));

export const rowsUnion = (rows: readonly [Blobs, ...Blobs[]]): RowsUnion => new RowsUnion(rows);

export const rowsWithin = <F extends ValueMap>(
  rows: Rows<F>,
  field: string,
  start: number,
  end: number,
): RowsWithin<F> => new RowsWithin(rows, field, start, end);

export const rowsAtMost = <F extends ValueMap>(rows: Rows<F>, field: string, boundField: string): RowsAtMost<F> =>
  new RowsAtMost(rows, field, boundField);

export const rowsLacking = <F extends ValueMap>(rows: Rows<F>, field: string): RowsLacking<F> =>
  new RowsLacking(rows, field);

export const rowsOfGroup = <F extends ValueMap>(rows: Rows<F>, field: string): RowsOfGroup<F> =>
  new RowsOfGroup(rows, field);
