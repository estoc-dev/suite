import {
  encodeObject,
  isInteger,
  type Reader,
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
import { inSetOrder, type LinkedValue, linkedValueOf, linkTo } from "./linked-values.ts";
import { fieldOf } from "./row-fields.ts";
import { rowsAt, rowsDeclaredAt, variantAt } from "./rows-declared-at.ts";
import { type ComparedValue, comparedTypes, type ValueObject, valueObjectOf, valueSchemas } from "./value-objects.ts";

function requireFieldComparedWith(rowSchema: SchemaObject, name: string, value: ValueObject): void {
  const type = typeNameOf(fieldOf(rowSchema, name));
  const refuse = (reason: string): never => {
    throw new Error(`a row of ${rowSchema.title} holds ${type} under ${name}, and ${reason}`);
  };
  if (!comparedTypes.includes(type)) refuse("what is compared is a link, a string, an integer or a boolean");
  if (value.of !== type) refuse("the value given is not one");
}

class RowsWhere<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof RowsWhere.schema>, F> {
  static readonly schema = schema("Rows Where", { rows: link(), field: string(), value: link() });

  static async read({ data }: RowsWhere["object"], reader: Reader): Promise<Rows<ValueMap>> {
    return rowsKeptBy(
      new RowsWhere(
        await rowsAt(reader, data.rows.link),
        data.field,
        await variantAt(reader, data.value.link, valueSchemas),
      ),
    );
  }

  readonly of = "rowsWhere";
  readonly field: string;
  readonly value: ValueObject;
  readonly object: TypedObject<DataOf<typeof RowsWhere.schema>>;

  constructor(rows: Rows<F>, field: string, value: ValueObject) {
    requireFieldComparedWith(rows.rowSchema, field, value);
    super(rows);
    this.field = field;
    this.value = value;
    this.object = encodeObject(RowsWhere.schema, {
      rows: linkTo(rows.formula.object),
      field,
      value: linkTo(value.object),
    });
  }

  protected override get linkedValues(): readonly LinkedValue[] {
    return [this.rows.formula, linkedValueOf(this.value.object)];
  }
}

class RowsUnion extends DeclaredRows<DataOf<typeof RowsUnion.schema>> {
  static readonly schema = schema("Rows Union", { rows: set(link()) });

  static async read({ data }: RowsUnion["object"], reader: Reader): Promise<Blobs> {
    return collectionPutTogether(await Promise.all(data.rows.map((rows) => rowsDeclaredAt(reader, rows.link))));
  }

  readonly of = "rowsUnion";
  readonly rows: readonly [Blobs, ...Blobs[]];
  readonly object: TypedObject<DataOf<typeof RowsUnion.schema>>;

  constructor(rows: readonly Blobs[]) {
    const [first, ...others] = inSetOrder(rows, (each) => each.formula.object.link);
    if (first === undefined) throw new Error("a union is of rows put together, and no rows are told here");
    super();
    this.rows = [first, ...others];
    this.object = encodeObject(RowsUnion.schema, { rows: setOf(this.rows.map((each) => linkTo(each.formula.object))) });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return this.rows.map((each) => each.formula);
  }

  get collectionDependencies(): readonly Blobs[] {
    return this.rows;
  }

  rowsLinkedAt(field: string): Blobs | undefined {
    const [first, ...others] = this.rows.map((rows) => rows.formula.rowsLinkedAt(field));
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
  const formula = new RowsUnion(rows);
  const widest = widestAmong(formula.rows);
  if (widest === undefined) throw new Error("the rows in a union are of one schema, and some of these are of another");
  return collectionLike(widest, formula);
}

function requireIntegerAt(rowSchema: SchemaObject, name: string): void {
  const field = fieldOf(rowSchema, name);
  if (field.type !== "integer" || field.optional === true)
    throw new Error(`a row of ${rowSchema.title} may hold no integer under ${name}`);
}

class RowsWithin<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof RowsWithin.schema>, F> {
  static readonly schema = schema("Rows Within", { rows: link(), field: string(), start: integer(), end: integer() });

  static async read({ data }: RowsWithin["object"], reader: Reader): Promise<Rows<ValueMap>> {
    return rowsKeptBy(new RowsWithin(await rowsAt(reader, data.rows.link), data.field, data.start, data.end));
  }

  readonly of = "rowsWithin";
  readonly field: string;
  readonly start: number;
  readonly end: number;
  readonly object: TypedObject<DataOf<typeof RowsWithin.schema>>;

  constructor(rows: Rows<F>, field: string, start: number, end: number) {
    requireIntegerAt(rows.rowSchema, field);
    if (!isInteger(start) || !isInteger(end))
      throw new Error(`rows are kept within integers of magnitude up to 2^53 - 1, and ${start} and ${end} are told`);
    super(rows);
    this.field = field;
    this.start = start;
    this.end = end;
    this.object = encodeObject(RowsWithin.schema, { rows: linkTo(rows.formula.object), field, start, end });
  }
}

function requireFieldsOfOneType(rowSchema: SchemaObject, field: string, boundField: string): void {
  const [type, boundType] = [typeNameOf(fieldOf(rowSchema, field)), typeNameOf(fieldOf(rowSchema, boundField))];
  if (type !== boundType)
    throw new Error(
      `a row of ${rowSchema.title} holds ${type} under ${field} and ${boundType} under ${boundField}, and a field is compared with one that holds the same type`,
    );
}

/**
 * - must: the queryable compares the two values in the order that `ascending` puts rows in, so a row is
 *   kept where the value under `field` comes no later than that under `boundField`.
 * - why: a row that leaves either field out is not kept, whatever place an order gives it, as a value
 *   left out comes before or after no other.
 */
class RowsAtMost<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof RowsAtMost.schema>, F> {
  static readonly schema = schema("Rows At Most", { rows: link(), field: string(), boundField: string() });

  static async read({ data }: RowsAtMost["object"], reader: Reader): Promise<Rows<ValueMap>> {
    return rowsKeptBy(new RowsAtMost(await rowsAt(reader, data.rows.link), data.field, data.boundField));
  }

  readonly of = "rowsAtMost";
  readonly field: string;
  readonly boundField: string;
  readonly object: TypedObject<DataOf<typeof RowsAtMost.schema>>;

  constructor(rows: Rows<F>, field: string, boundField: string) {
    requireFieldsOfOneType(rows.rowSchema, field, boundField);
    super(rows);
    this.field = field;
    this.boundField = boundField;
    this.object = encodeObject(RowsAtMost.schema, { rows: linkTo(rows.formula.object), field, boundField });
  }
}

function requireOptionalAt(rowSchema: SchemaObject, name: string): void {
  if (fieldOf(rowSchema, name).optional !== true)
    throw new Error(`each row of ${rowSchema.title} holds a value under ${name}, so none lacks one`);
}

class RowsLacking<F extends ValueMap = ValueMap> extends KeptRows<DataOf<typeof RowsLacking.schema>, F> {
  static readonly schema = schema("Rows Lacking", { rows: link(), field: string() });

  static async read({ data }: RowsLacking["object"], reader: Reader): Promise<Rows<ValueMap>> {
    return rowsKeptBy(new RowsLacking(await rowsAt(reader, data.rows.link), data.field));
  }

  readonly of = "rowsLacking";
  readonly field: string;
  readonly object: TypedObject<DataOf<typeof RowsLacking.schema>>;

  constructor(rows: Rows<F>, field: string) {
    requireOptionalAt(rows.rowSchema, field);
    super(rows);
    this.field = field;
    this.object = encodeObject(RowsLacking.schema, { rows: linkTo(rows.formula.object), field });
  }
}

export { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin };

type RowsKept<F extends ValueMap> = RowsWhere<F> | RowsWithin<F> | RowsAtMost<F> | RowsLacking<F> | RowsOfGroup<F>;

export const rowsKeptBy = <F extends ValueMap>(formula: RowsKept<F>): Rows<F> =>
  new Rows(formula, formula.rows.rowSchema);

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
