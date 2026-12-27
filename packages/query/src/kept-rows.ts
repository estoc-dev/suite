import { type DataObject, encodeObject, isInteger, type SchemaObject, typeNameOf } from "@estoc/object";
import { integer, link, schema, set, string } from "@estoc/schema";
import { CollectionNode, KeptRows } from "./collection-node.ts";
import type { RowsOfGroup } from "./groups.ts";
import { linkSetOf } from "./links.ts";
import { type MemberType, typeCommonTo } from "./member-type.ts";
import { type ClassOf, isRowQuery, type Query, queryOfType, RowQuery } from "./queries.ts";
import { readLinkedQuery, readLinkedRowQuery, readLinkedVariant } from "./read-query.ts";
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

  static async read(object: RowsWhere["object"]): Promise<RowQuery<SchemaObject>> {
    const { data } = object;
    return rowsKeptBy(
      new RowsWhere(
        await readLinkedRowQuery(object, data.rows),
        data.field,
        await readLinkedVariant(object, data.value, valueSchemas),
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

  constructor(rows: RowQuery<S>, field: string, value: ValueObject) {
    requireFieldComparedWith(rows.rowSchema, field, value);
    super(rows);
    this.field = field;
    this.value = value;
    this.comparedValue = valueHeldBy(value);
    this.object = encodeObject(RowsWhere.schema, {
      rows: rows.node.object,
      field,
      value: value.object,
    });
  }
}

class RowsUnion extends CollectionNode<typeof RowsUnion.schema> {
  static readonly schema = schema("Rows Union", { rows: set(link()) });

  static async read(object: RowsUnion["object"]): Promise<Query> {
    const { data } = object;
    return uniteQueries(await Array.fromAsync(data.rows, (rows) => readLinkedQuery(object, rows)));
  }

  readonly of = "rowsUnion";
  readonly rows: readonly [Query, ...Query[]];
  readonly memberType: MemberType;
  readonly object: DataObject<typeof RowsUnion.schema>;

  constructor(rows: readonly Query[]) {
    const {
      blobs,
      items: [first, ...others],
    } = linkSetOf(rows, (each) => each.node.object);
    if (first === undefined) throw new Error("a union is of rows put together, and no rows are told here");
    const inputs = [first, ...others] as const;
    super(inputs);
    this.rows = inputs;
    this.memberType = typeCommonTo([first.node.memberType, ...others.map(({ node }) => node.memberType)]);
    this.object = encodeObject(RowsUnion.schema, { rows: blobs });
  }

  collectionLinkedAt(field: string): Query | undefined {
    const [first, ...others] = this.rows.map((rows) => rows.node.collectionLinkedAt(field));
    if (first === undefined) return undefined;
    const othersTold = others.filter((each): each is Query => each !== undefined);
    if (othersTold.length !== others.length) return undefined;
    return holdRowsOfTwoSchemas([first, ...othersTold]) ? undefined : uniteQueries([first, ...othersTold]);
  }
}

const holdRowsOfTwoSchemas = (queries: readonly Query[]): boolean =>
  queries.every(isRowQuery) && new Set(queries.map(({ rowSchema }) => rowSchema.link)).size > 1;

/**
 * why: of the class that the type common to the queries tells, which is objects for rows of two schemas, as a
 * query given rows as its input may put those together where it was declared of objects.
 */
export function uniteQueries(rows: readonly Query[]): Query {
  const node = new RowsUnion(rows);
  return queryOfType(node.memberType, node);
}

function requireIntegerAt(rowSchema: SchemaObject, name: string): void {
  const field = fieldOf(rowSchema, name);
  if (field.type !== "integer" || field.optional === true)
    throw new Error(`a row of ${rowSchema.title} may hold no integer under ${name}`);
}

class RowsWithin<S extends SchemaObject = SchemaObject> extends KeptRows<typeof RowsWithin.schema, S> {
  static readonly schema = schema("Rows Within", { rows: link(), field: string(), start: integer(), end: integer() });

  static async read(object: RowsWithin["object"]): Promise<RowQuery<SchemaObject>> {
    const { data } = object;
    return rowsKeptBy(new RowsWithin(await readLinkedRowQuery(object, data.rows), data.field, data.start, data.end));
  }

  readonly of = "rowsWithin";
  readonly field: string;
  readonly start: number;
  readonly end: number;
  readonly object: DataObject<typeof RowsWithin.schema>;

  constructor(rows: RowQuery<S>, field: string, start: number, end: number) {
    requireIntegerAt(rows.rowSchema, field);
    if (!isInteger(start) || !isInteger(end))
      throw new Error(`rows are kept within integers of magnitude up to 2^53 - 1, and ${start} and ${end} are told`);
    super(rows);
    this.field = field;
    this.start = start;
    this.end = end;
    this.object = encodeObject(RowsWithin.schema, { rows: rows.node.object, field, start, end });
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

  static async read(object: RowsAtMost["object"]): Promise<RowQuery<SchemaObject>> {
    const { data } = object;
    return rowsKeptBy(new RowsAtMost(await readLinkedRowQuery(object, data.rows), data.field, data.boundField));
  }

  readonly of = "rowsAtMost";
  readonly field: string;
  readonly boundField: string;
  readonly object: DataObject<typeof RowsAtMost.schema>;

  constructor(rows: RowQuery<S>, field: string, boundField: string) {
    requireFieldsOfOneType(rows.rowSchema, field, boundField);
    super(rows);
    this.field = field;
    this.boundField = boundField;
    this.object = encodeObject(RowsAtMost.schema, { rows: rows.node.object, field, boundField });
  }
}

function requireOptionalAt(rowSchema: SchemaObject, name: string): void {
  if (fieldOf(rowSchema, name).optional !== true)
    throw new Error(`each row of ${rowSchema.title} holds a value under ${name}, so none lacks one`);
}

class RowsLacking<S extends SchemaObject = SchemaObject> extends KeptRows<typeof RowsLacking.schema, S> {
  static readonly schema = schema("Rows Lacking", { rows: link(), field: string() });

  static async read(object: RowsLacking["object"]): Promise<RowQuery<SchemaObject>> {
    const { data } = object;
    return rowsKeptBy(new RowsLacking(await readLinkedRowQuery(object, data.rows), data.field));
  }

  readonly of = "rowsLacking";
  readonly field: string;
  readonly object: DataObject<typeof RowsLacking.schema>;

  constructor(rows: RowQuery<S>, field: string) {
    requireOptionalAt(rows.rowSchema, field);
    super(rows);
    this.field = field;
    this.object = encodeObject(RowsLacking.schema, { rows: rows.node.object, field });
  }
}

export { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin };

type RowsKept<S extends SchemaObject> = RowsWhere<S> | RowsWithin<S> | RowsAtMost<S> | RowsLacking<S> | RowsOfGroup<S>;

export const rowsKeptBy = <S extends SchemaObject>(node: RowsKept<S>): RowQuery<S> =>
  new RowQuery(node, node.rows.rowSchema);

export const rowsWhere = <S extends SchemaObject>(
  rows: RowQuery<S>,
  field: string,
  value: ComparedValue,
): RowQuery<S> =>
  rowsKeptBy(new RowsWhere(rows, field, valueObjectOf(value, typeNameOf(fieldOf(rows.rowSchema, field)))));

export function rowsUnion<C extends Query>(rows: readonly [C, ...C[]]): ClassOf<C> {
  // why: `C` may be rows of any schema, which holds rows of two, and those put together are objects, while `ClassOf<C>` would tell rows, whose fields are read as those of one schema.
  if (holdRowsOfTwoSchemas(rows))
    throw new Error("the rows in a union are of one schema, and some of these are of another");
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: each query put together is of the class of `C` or narrower, and so is the class common to them, which the types do not work out.
  return uniteQueries(rows) as ClassOf<C>;
}

export const rowsWithin = <S extends SchemaObject>(
  rows: RowQuery<S>,
  field: string,
  start: number,
  end: number,
): RowQuery<S> => rowsKeptBy(new RowsWithin(rows, field, start, end));

export const rowsAtMost = <S extends SchemaObject>(rows: RowQuery<S>, field: string, boundField: string): RowQuery<S> =>
  rowsKeptBy(new RowsAtMost(rows, field, boundField));

export const rowsLacking = <S extends SchemaObject>(rows: RowQuery<S>, field: string): RowQuery<S> =>
  rowsKeptBy(new RowsLacking(rows, field));
