import { type DataObject, encodeObject, isInteger, type SchemaObject, typeNameOf } from "@estoc/object";
import { integer, link, schema, set, string } from "@estoc/schema";
import { type Blobs, type ClassOf, collectionLike, isRows, Objects, Rows } from "./collection.ts";
import { collectionAt, rowsAt, valuesAt, variantAt } from "./collection-at.ts";
import { CollectionDerivation, KeptRows } from "./collection-derivation.ts";
import { collectionsGivingMembersOf, collectionsOnce } from "./collections-giving-rows.ts";
import type { RowsOfGroup } from "./groups.ts";
import { linkSetOf, linkTo } from "./links.ts";
import { fieldOf } from "./row-fields.ts";
import {
  type ComparedValue,
  comparedTypes,
  type ValueObject,
  valueHeldBy,
  valueObjectOf,
  valueSchemas,
} from "./value-objects.ts";

function requireFieldComparedWith(rowSchema: SchemaObject, name: string, value: ValueObject): void {
  const type = typeNameOf(fieldOf(rowSchema, name));
  const refuse = (reason: string): never => {
    throw new Error(`a row of ${rowSchema.title} holds ${type} under ${name}, and ${reason}`);
  };
  if (!comparedTypes.includes(type)) refuse("what is compared is a link, a string, an integer or a boolean");
  if (value.of !== type) refuse("the value given is not one");
}

class RowsWhere<S extends SchemaObject = SchemaObject> extends KeptRows<typeof RowsWhere.schema, S> {
  static readonly schema = schema("Rows Where", { rows: link(), field: string(), value: link() });

  static async read(object: RowsWhere["object"]): Promise<Rows<SchemaObject>> {
    const { data } = object;
    return rowsKeptBy(
      new RowsWhere(
        await rowsAt(object, data.rows.link),
        data.field,
        await variantAt(object, data.value.link, valueSchemas),
      ),
    );
  }

  readonly of = "rowsWhere";
  readonly field: string;
  readonly value: ValueObject;
  /**
   * why: read of the object of the value where the rows are declared, so a digest that is of no link is refused
   * there, and not by what runs the query.
   */
  readonly comparedValue: ComparedValue;
  readonly object: DataObject<typeof RowsWhere.schema>;

  constructor(rows: Rows<S>, field: string, value: ValueObject) {
    requireFieldComparedWith(rows.rowSchema, field, value);
    super(rows);
    this.field = field;
    this.value = value;
    this.comparedValue = valueHeldBy(value);
    this.object = encodeObject(RowsWhere.schema, {
      rows: linkTo(rows.query.object),
      field,
      value: linkTo(value.object),
    });
  }
}

class RowsUnion extends CollectionDerivation<typeof RowsUnion.schema> {
  static readonly schema = schema("Rows Union", { rows: set(link()) });

  static async read(object: RowsUnion["object"]): Promise<Blobs> {
    const { data } = object;
    return collectionPutTogether(await valuesAt(data.rows, (link) => collectionAt(object, link)));
  }

  readonly of = "rowsUnion";
  readonly rows: readonly [Blobs, ...Blobs[]];
  readonly object: DataObject<typeof RowsUnion.schema>;

  constructor(rows: readonly Blobs[]) {
    const {
      links,
      items: [first, ...others],
    } = linkSetOf(rows, (each) => each.query.object);
    if (first === undefined) throw new Error("a union is of rows put together, and no rows are told here");
    const inputs = [first, ...others] as const;
    super(inputs);
    this.rows = inputs;
    this.object = encodeObject(RowsUnion.schema, { rows: links });
  }

  collectionLinkedAt(field: string): Blobs | undefined {
    const [first, ...others] = this.rows.map((rows) => rows.query.collectionLinkedAt(field));
    if (first === undefined) return undefined;
    const othersTold = others.filter((each): each is Blobs => each !== undefined);
    if (othersTold.length !== others.length) return undefined;
    return widestAmong([first, ...othersTold]) === undefined
      ? undefined
      : collectionPutTogether([first, ...othersTold]);
  }

  collectionsGivingRowsLinkedAt(field: string): readonly Rows<SchemaObject>[] {
    return collectionsOnce(this.rows.flatMap(({ query }) => query.collectionsGivingRowsLinkedAt(field)));
  }

  override get collectionsGivingMembers(): readonly Rows<SchemaObject>[] {
    return collectionsOnce(this.rows.flatMap(collectionsGivingMembersOf));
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
  const query = new RowsUnion(rows);
  const widest = widestAmong(query.rows);
  if (widest === undefined) throw new Error("the rows in a union are of one schema, and some of these are of another");
  return collectionLike(widest, query);
}

function requireIntegerAt(rowSchema: SchemaObject, name: string): void {
  const field = fieldOf(rowSchema, name);
  if (field.type !== "integer" || field.optional === true)
    throw new Error(`a row of ${rowSchema.title} may hold no integer under ${name}`);
}

class RowsWithin<S extends SchemaObject = SchemaObject> extends KeptRows<typeof RowsWithin.schema, S> {
  static readonly schema = schema("Rows Within", { rows: link(), field: string(), start: integer(), end: integer() });

  static async read(object: RowsWithin["object"]): Promise<Rows<SchemaObject>> {
    const { data } = object;
    return rowsKeptBy(new RowsWithin(await rowsAt(object, data.rows.link), data.field, data.start, data.end));
  }

  readonly of = "rowsWithin";
  readonly field: string;
  readonly start: number;
  readonly end: number;
  readonly object: DataObject<typeof RowsWithin.schema>;

  constructor(rows: Rows<S>, field: string, start: number, end: number) {
    requireIntegerAt(rows.rowSchema, field);
    if (!isInteger(start) || !isInteger(end))
      throw new Error(`rows are kept within integers of magnitude up to 2^53 - 1, and ${start} and ${end} are told`);
    super(rows);
    this.field = field;
    this.start = start;
    this.end = end;
    this.object = encodeObject(RowsWithin.schema, { rows: linkTo(rows.query.object), field, start, end });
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
class RowsAtMost<S extends SchemaObject = SchemaObject> extends KeptRows<typeof RowsAtMost.schema, S> {
  static readonly schema = schema("Rows At Most", { rows: link(), field: string(), boundField: string() });

  static async read(object: RowsAtMost["object"]): Promise<Rows<SchemaObject>> {
    const { data } = object;
    return rowsKeptBy(new RowsAtMost(await rowsAt(object, data.rows.link), data.field, data.boundField));
  }

  readonly of = "rowsAtMost";
  readonly field: string;
  readonly boundField: string;
  readonly object: DataObject<typeof RowsAtMost.schema>;

  constructor(rows: Rows<S>, field: string, boundField: string) {
    requireFieldsOfOneType(rows.rowSchema, field, boundField);
    super(rows);
    this.field = field;
    this.boundField = boundField;
    this.object = encodeObject(RowsAtMost.schema, { rows: linkTo(rows.query.object), field, boundField });
  }
}

function requireOptionalAt(rowSchema: SchemaObject, name: string): void {
  if (fieldOf(rowSchema, name).optional !== true)
    throw new Error(`each row of ${rowSchema.title} holds a value under ${name}, so none lacks one`);
}

class RowsLacking<S extends SchemaObject = SchemaObject> extends KeptRows<typeof RowsLacking.schema, S> {
  static readonly schema = schema("Rows Lacking", { rows: link(), field: string() });

  static async read(object: RowsLacking["object"]): Promise<Rows<SchemaObject>> {
    const { data } = object;
    return rowsKeptBy(new RowsLacking(await rowsAt(object, data.rows.link), data.field));
  }

  readonly of = "rowsLacking";
  readonly field: string;
  readonly object: DataObject<typeof RowsLacking.schema>;

  constructor(rows: Rows<S>, field: string) {
    requireOptionalAt(rows.rowSchema, field);
    super(rows);
    this.field = field;
    this.object = encodeObject(RowsLacking.schema, { rows: linkTo(rows.query.object), field });
  }
}

export { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin };

type RowsKept<S extends SchemaObject> = RowsWhere<S> | RowsWithin<S> | RowsAtMost<S> | RowsLacking<S> | RowsOfGroup<S>;

export const rowsKeptBy = <S extends SchemaObject>(query: RowsKept<S>): Rows<S> =>
  new Rows(query, query.rows.rowSchema);

export const rowsWhere = <S extends SchemaObject>(rows: Rows<S>, field: string, value: ComparedValue): Rows<S> =>
  rowsKeptBy(new RowsWhere(rows, field, valueObjectOf(value, typeNameOf(fieldOf(rows.rowSchema, field)))));

export const rowsUnion = <C extends Blobs>(rows: readonly [C, ...C[]]): ClassOf<C> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: each collection put together is of the class of `C` or narrower, and so is the class common to them, which the types do not work out.
  collectionPutTogether(rows) as ClassOf<C>;

export const rowsWithin = <S extends SchemaObject>(rows: Rows<S>, field: string, start: number, end: number): Rows<S> =>
  rowsKeptBy(new RowsWithin(rows, field, start, end));

export const rowsAtMost = <S extends SchemaObject>(rows: Rows<S>, field: string, boundField: string): Rows<S> =>
  rowsKeptBy(new RowsAtMost(rows, field, boundField));

export const rowsLacking = <S extends SchemaObject>(rows: Rows<S>, field: string): Rows<S> =>
  rowsKeptBy(new RowsLacking(rows, field));
