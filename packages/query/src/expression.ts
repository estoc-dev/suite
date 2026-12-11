import {
  type EncodedObject,
  encodeObject,
  type Field,
  hasLoneSurrogate,
  isInteger,
  itemsOf,
  type Link,
  LinkValue,
  namedSchemaOf,
  type Schema,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, integer, link, optional, schema } from "@estoc/schema";
import type { FunctionName, NamedFunction } from "./named-function.ts";

export interface RowsGiven<F extends ValueMap = ValueMap> {
  readonly rowSchema: Schema<F>;
}

export const linkSchema = schema("Link", { link: link() });

export type LinkData = DataOf<typeof linkSchema>;

export interface HeldBlobs<F extends ValueMap = LinkData> extends RowsGiven<F> {
  readonly of: "heldBlobs";
}

/**
 * must: a queryable gives a blob the count of the blobs held up to it and with it under `place`, so a blob
 * is of each snapshot of at least that many. The store tells it, and the bytes do not.
 */
export const placedBlobSchema = schema("Placed Blob", {
  blob: link(),
  place: integer(),
  size: integer(),
  schema: optional(link<Schema>()),
});

export type PlacedBlobData = DataOf<typeof placedBlobSchema>;

/** must: `bytes` are those of `blob`, and `place` is its place among the blobs of the store that holds it. */
export function placedBlobOf(blob: Link<unknown>, place: number, bytes: Uint8Array): EncodedObject<PlacedBlobData> {
  const schemaNamed = namedSchemaOf(bytes);
  return encodeObject(placedBlobSchema, {
    blob: new LinkValue(blob),
    place,
    size: bytes.length,
    ...(schemaNamed === undefined ? {} : { schema: new LinkValue(schemaNamed) }),
  });
}

export interface PlacedBlobs<F extends ValueMap = PlacedBlobData> extends RowsGiven<F> {
  readonly of: "placedBlobs";
}

/**
 * why: the rows of links read are a parameter of it and not one of the expressions below, so a queryable
 * that reads links of more kinds than are declared here puts these among its own.
 */
export interface RowsOfSchema<L, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOf";
  readonly links: L;
}

/**
 * why: the function is told by its name alone, so an expression is data, and a queryable that runs
 * functions looks the name up among those it was given.
 */
export interface RowsOfFunction<L, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOfFunction";
  readonly links: L;
  readonly name: FunctionName;
}

export const heldObjectSchema = schema("Held Object", { schema: link<Schema>(), object: link() });

export type HeldObjectData = DataOf<typeof heldObjectSchema>;

export interface RowsOfObjects<L, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOfObjects";
  readonly links: L;
}

export type ComparedValue = LinkValue<unknown> | string | number | boolean;

export interface RowsWhere<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsWhere";
  readonly rows: R;
  readonly field: string;
  readonly value: ComparedValue;
}

export type TakenValue =
  | { readonly take: "field"; readonly name: string }
  | { readonly take: "link" }
  | { readonly take: "fieldAt"; readonly link: string; readonly name: string };

export type TakenField = readonly [rowField: string, taken: TakenValue];

export interface RowsTaking<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsTaking";
  readonly rows: R;
  readonly taken: readonly TakenField[];
}

export interface RowsUnion<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsUnion";
  readonly rows: readonly [R, ...R[]];
}

/**
 * why: one schema for the entries of every join, as a schema says that a field holds a link and not
 * what the link leads to. Which rows are on each side is told by the expression and by the types.
 */
export const entrySchema = schema("Entry", { left: link(), right: link() });

export type EntryData<L extends ValueMap = ValueMap, T = EncodedObject> = {
  readonly left: LinkValue<EncodedObject<L>>;
  readonly right: LinkValue<T>;
};

export interface RowsJoinedAt<A, B, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsJoinedAt";
  readonly left: A;
  readonly field: string;
  readonly right: B;
}

export type JoinReach = "links" | "closure";

/**
 * why: no rows stand on the right, as what a row on the left links to tells every link its entries
 * reach, and entries are kept to the rows of others by joining them at `right`.
 */
export interface RowsReached<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsReached";
  readonly left: R;
  readonly field: string;
  readonly reach: JoinReach;
}

/**
 * why: a schema of its own, since each row on the left gives an entry whether or not a row on the right
 * holds the same, and so `right` is left out where none does.
 */
export const leftJoinedEntrySchema = schema("Left Joined Entry", { left: link(), right: optional(link()) });

export type LeftJoinedEntryData<L extends ValueMap = ValueMap, T = EncodedObject> = {
  readonly left: LinkValue<EncodedObject<L>>;
  readonly right?: LinkValue<T>;
};

export type SameFields = readonly [field: string, rightField: string];

export type FieldsJoined = readonly [SameFields, ...SameFields[]];

export interface RowsJoinedWhere<A, B, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsJoinedWhere";
  readonly left: A;
  readonly right: B;
  readonly same: FieldsJoined;
}

export interface RowsLeftJoinedWhere<A, B, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsLeftJoinedWhere";
  readonly left: A;
  readonly right: B;
  readonly same: FieldsJoined;
}

/**
 * why: one schema for the rows of every ordering, as for the entries of every join. Which rows are
 * put in order is told by the expression and by the types.
 */
export const orderedRowSchema = schema("Ordered Row", { index: integer(), row: link() });

export type OrderedRowData<F extends ValueMap = ValueMap> = {
  readonly index: number;
  readonly row: LinkValue<EncodedObject<F>>;
};

export interface OrderingField<N extends string = string> {
  readonly field: N;
  readonly direction: "ascending" | "descending";
}

export const ascending = <N extends string>(field: N): OrderingField<N> => ({ field, direction: "ascending" });

export const descending = <N extends string>(field: N): OrderingField<N> => ({ field, direction: "descending" });

/**
 * - why: the order is held by the rows it gives, each under `index`, and not by the place a row is read
 *   at, so what reads a part of the order compares that field as any other.
 * - must: which value goes first is the queryable's to tell, and it puts the rows in one order each time
 *   it reads a snapshot, also those that hold the same under each field of `by`.
 */
export interface RowsOrderedBy<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOrderedBy";
  readonly rows: R;
  readonly by: readonly OrderingField[];
}

/**
 * - why: one schema for the items of every array and set, as for the entries of every join. Which rows
 *   they are items of is told by the expression and by the types, and what they link to by the types alone.
 * - why: an item holds its index as well, so two items of an array that hold the same are two rows.
 */
export const itemSchema = schema("Item", { row: link(), index: integer(), item: link() });

export type ItemData<F extends ValueMap = ValueMap, T = unknown> = {
  readonly row: LinkValue<EncodedObject<F>>;
  readonly index: number;
  readonly item: LinkValue<T>;
};

export interface RowsOfItemsAt<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOfItemsAt";
  readonly rows: R;
  readonly field: string;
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

/**
 * must: one is made by what this module gives alone, which holds each field named to the rows read,
 * since a queryable may read it without checking them again.
 */
export type RowsExpression<F extends ValueMap = ValueMap> =
  | HeldBlobs<F>
  | PlacedBlobs<F>
  | RowsOfSchema<RowsExpression<LinkData>, F>
  | RowsOfFunction<RowsExpression<LinkData>, F>
  | RowsOfObjects<RowsExpression<LinkData>, F>
  | RowsWhere<RowsExpression, F>
  | RowsTaking<RowsExpression, F>
  | RowsUnion<RowsExpression, F>
  | RowsJoinedAt<RowsExpression, RowsExpression, F>
  | RowsReached<RowsExpression, F>
  | RowsJoinedWhere<RowsExpression, RowsExpression, F>
  | RowsLeftJoinedWhere<RowsExpression, RowsExpression, F>
  | RowsOrderedBy<RowsExpression, F>
  | RowsOfItemsAt<RowsExpression, F>
  | RowsWithin<RowsExpression, F>
  | RowsAtMost<RowsExpression, F>
  | RowsLacking<RowsExpression, F>
  | RowsOfGroup<RowsExpression, F>
  | RowsOfEachGroup<RowsExpression, F>;

type RowsOfAnyKind = RowsGiven & { readonly of: string };

/**
 * - why: the rows linked to are told as any rows of the tree. Were their type inferred of the rows given,
 *   a side of a join would be told to be of the kind of the rows compared over that join.
 * - why: a queryable may put kinds of its own among those declared here, and of the rows of such a tree
 *   no more is told than the schema they give.
 * - must: such a queryable gives no kind of its own a name declared here, and makes the kinds declared
 *   here by what this module gives, which holds the rows they read to give a schema.
 */
export function rowsLinkedAt(rows: RowsExpression, field: string): RowsExpression | undefined;
export function rowsLinkedAt(rows: RowsOfAnyKind, field: string): RowsGiven | undefined;
export function rowsLinkedAt(rows: RowsOfAnyKind, field: string): RowsGiven | undefined {
  switch (rows.of) {
    case "rowsReached":
      return field === "left" ? (rows as RowsReached<RowsOfAnyKind>).left : undefined;
    case "rowsJoinedAt":
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere": {
      const { left, right } = rows as
        | RowsJoinedAt<RowsOfAnyKind, RowsOfAnyKind>
        | RowsJoinedWhere<RowsOfAnyKind, RowsOfAnyKind>;
      if (field === "left") return left;
      return field === "right" ? right : undefined;
    }
    case "rowsOrderedBy":
    case "rowsOfItemsAt":
      return field === "row" ? (rows as RowsOrderedBy<RowsOfAnyKind> | RowsOfItemsAt<RowsOfAnyKind>).rows : undefined;
    case "rowsTaking": {
      const { rows: rowsRead, taken } = rows as RowsTaking<RowsOfAnyKind>;
      const takenValue = taken.find(([rowField]) => rowField === field)?.[1];
      if (takenValue?.take === "link") return rowsRead;
      return takenValue?.take === "field" ? rowsLinkedAt(rowsRead, takenValue.name) : undefined;
    }
    case "rowsUnion":
      return rowsLinkedAtEach((rows as RowsUnion<RowsOfAnyKind>).rows, field);
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
    case "rowsOfGroup":
      return rowsLinkedAt((rows as RowsWhere<RowsOfAnyKind> | RowsWithin<RowsOfAnyKind>).rows, field);
    default:
      return undefined;
  }
}

/**
 * why: rows put together link to those that each of them links to, put together as well, which one union
 * holds only where they are of one schema.
 */
function rowsLinkedAtEach(rowsPutTogether: readonly RowsOfAnyKind[], field: string): RowsGiven | undefined {
  const [first, ...others] = rowsPutTogether.map((rows) => rowsLinkedAt(rows, field));
  if (first === undefined) return undefined;
  const othersOfOneSchema = others.filter((each): each is RowsGiven => each?.rowSchema.link === first.rowSchema.link);
  return othersOfOneSchema.length === others.length ? rowsUnion([first, ...othersOfOneSchema]) : undefined;
}

/**
 * why: told by the kind of the rows and not by the rows `row` links to, as the items of an array link to
 * a row under `row` and hold an index, which is their place in that array alone.
 */
export function orderingOf(rows: RowsOfAnyKind): RowsOrderedBy<RowsGiven> {
  switch (rows.of) {
    case "rowsOrderedBy":
      return rows as RowsOrderedBy<RowsGiven>;
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsOfGroup":
      return orderingOf((rows as RowsWhere<RowsOfAnyKind> | RowsWithin<RowsOfAnyKind>).rows);
    default:
      throw new Error(`rows of ${rows.rowSchema.document.title} are not those of one ordering`);
  }
}

export function fieldOf({ document }: Schema, name: string): Field {
  const field = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
  if (field === undefined) throw new Error(`a row of ${document.title} has no field ${name}`);
  return field;
}

export function requireFieldIn({ document }: Schema): void {
  if (Object.keys(document.fields).length === 0)
    throw new Error(`rows of ${document.title} hold no field, so they tell only whether there are any`);
}

export function requireLinkAt({ document }: Schema, name: string): void {
  const field = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
  if (field?.type !== "link" || field.optional === true)
    throw new Error(`a row of ${document.title} may hold no link under ${name}`);
}

function requireLinksAt({ document }: Schema, name: string): void {
  const field = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
  if (field === undefined || itemsOf(field)?.type !== "link")
    throw new Error(`a row of ${document.title} may hold no array or set of links under ${name}`);
}

const comparedTypes: readonly string[] = ["link", "string", "integer", "boolean"];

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

function requireFieldsJoined(left: Schema, right: Schema, [field, rightField]: SameFields): void {
  const [type, rightType] = [typeNameOf(fieldOf(left, field)), typeNameOf(fieldOf(right, rightField))];
  // why: a link is kept otherwise under a field that takes any value than under one that takes a link, so the two are not compared.
  if (type !== rightType || !(type === "any" || comparedTypes.includes(type)))
    throw new Error(
      `a row of ${left.document.title} holds ${type} under ${field} and one of ${right.document.title} holds ${rightType} under ${rightField}, and rows are joined where both hold a link, a string, an integer, a boolean or a value of any type`,
    );
}

export function requireKeyAt(rowSchema: Schema, name: string): void {
  const field = fieldOf(rowSchema, name);
  // why: a group is the rows that hold one value, so its key is a value that rows are compared with.
  if (field.optional === true || !comparedTypes.includes(typeNameOf(field)))
    throw new Error(
      `a row of ${rowSchema.document.title} may hold no link, string, integer or boolean under ${name}, which rows are grouped by`,
    );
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

export type FieldGiving<F extends ValueMap, T> = {
  [M in keyof F & string]: [F[M]] extends [T] ? M : never;
}[keyof F & string];

export type FieldTaking<G extends ValueMap, T> = {
  [N in keyof G & string]: [T] extends [G[N]] ? N : never;
}[keyof G & string];

export class TakenFields<R extends RowsGiven, G extends ValueMap> {
  readonly #rowsRead: R;
  readonly #rowSchema: Schema<G>;
  readonly #rowsLinkedAt: (field: string) => RowsGiven | undefined;
  // why: not a parameter of the constructor, where a list would be taken that nothing held to the rows read.
  #fields: readonly TakenField[] = [];

  /** must: `rowsLinkedAt` gives the rows that `rowsRead` link to under a field, or none where the expression does not tell. */
  constructor(rowsRead: R, rowSchema: Schema<G>, rowsLinkedAt: (field: string) => RowsGiven | undefined) {
    requireFieldIn(rowSchema);
    this.#rowsRead = rowsRead;
    this.#rowSchema = rowSchema;
    this.#rowsLinkedAt = rowsLinkedAt;
  }

  takingField(rowField: string, field: string): TakenFields<R, G> {
    return this.#taking(rowField, { take: "field", name: field }, this.#fieldTakenOf(this.#rowsRead, rowField, field));
  }

  takingFieldAt(rowField: string, link: string, field: string): TakenFields<R, G> {
    const rowsLinked = this.#rowsLinkedAt(link);
    if (rowsLinked === undefined)
      throw new Error(
        `${this.#told(rowField)} takes a field of what ${link} links to, and nothing tells which rows a row of ${this.#rowsRead.rowSchema.document.title} links to there`,
      );
    const fieldRead = this.#fieldTakenOf(rowsLinked, rowField, field);
    // why: a row that leaves the link out has no row to take the field of, so it leaves the field out.
    if (
      fieldOf(this.#rowsRead.rowSchema, link).optional === true &&
      fieldOf(this.#rowSchema, rowField).optional !== true
    )
      throw new Error(
        `${this.#told(rowField)} takes a field of what ${link} links to, which a row of ${this.#rowsRead.rowSchema.document.title} may leave out`,
      );
    return this.#taking(rowField, { take: "fieldAt", link, name: field }, fieldRead);
  }

  takingLink(rowField: string): TakenFields<R, G> {
    return this.#taking(rowField, { take: "link" }, { type: "link" });
  }

  rowsExpression(): RowsTaking<R, G> {
    const { title, fields } = this.#rowSchema.document;
    const untold = Object.keys(fields).filter((name) => !this.#isTold(name));
    if (untold.length > 0) throw new Error(`rows of ${title} are not told what they take for ${untold.join(", ")}`);
    return { of: "rowsTaking", rows: this.#rowsRead, rowSchema: this.#rowSchema, taken: this.#fields };
  }

  #told(rowField: string): string {
    return `the field ${rowField} of ${this.#rowSchema.document.title}`;
  }

  #fieldTakenOf({ rowSchema }: RowsGiven, rowField: string, field: string): Field {
    const fieldRead = fieldOf(rowSchema, field);
    // why: a row leaves out what the row it is taken of left out, which a field that each row holds cannot.
    if (fieldRead.optional === true && fieldOf(this.#rowSchema, rowField).optional !== true)
      throw new Error(
        `${this.#told(rowField)} takes the field ${field}, which a row of ${rowSchema.document.title} may leave out`,
      );
    return fieldRead;
  }

  #isTold(rowField: string): boolean {
    return this.#fields.some(([told]) => told === rowField);
  }

  #taking(rowField: string, taken: TakenValue, given: Field): TakenFields<R, G> {
    const [type, rowType] = [typeNameOf(given), typeNameOf(fieldOf(this.#rowSchema, rowField))];
    if (this.#isTold(rowField)) throw new Error(`${this.#told(rowField)} is told twice what it takes`);
    if (type !== rowType) throw new Error(`${this.#told(rowField)} holds ${rowType}, and is given ${type}`);
    const nextFields = new TakenFields(this.#rowsRead, this.#rowSchema, this.#rowsLinkedAt);
    nextFields.#fields = [...this.#fields, [rowField, taken]];
    return nextFields;
  }
}

export function rowsOfSchema<L extends RowsGiven, F extends ValueMap>(
  links: L,
  rowSchema: Schema<F>,
): RowsOfSchema<L, F> {
  requireLinkAt(links.rowSchema, "link");
  return { of: "rowsOf", links, rowSchema };
}

export function rowsOfFunction<L extends RowsGiven, F extends ValueMap>(
  links: L,
  { name, rows }: NamedFunction<F>,
): RowsOfFunction<L, F> {
  requireLinkAt(links.rowSchema, "link");
  return { of: "rowsOfFunction", links, name, rowSchema: rows };
}

export function rowsOfObjects<L extends RowsGiven>(links: L): RowsOfObjects<L, HeldObjectData> {
  requireLinkAt(links.rowSchema, "link");
  return { of: "rowsOfObjects", links, rowSchema: heldObjectSchema };
}

export function linksAt<R extends RowsGiven>(rows: R, field: string): RowsTaking<R, LinkData> {
  requireLinkAt(rows.rowSchema, field);
  // why: not told through TakenFields, which asks the kind of the rows to tell what they link to, and the one
  // field taken here is of the rows themselves.
  return { of: "rowsTaking", rows, rowSchema: linkSchema, taken: [["link", { take: "field", name: field }]] };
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

// why: the compiler is told what each side links to, and the one schema of entries says it of neither.
const entrySchemaOf = <L extends ValueMap, T>(): Schema<EntryData<L, T>> =>
  entrySchema as Schema<ValueMap> as Schema<EntryData<L, T>>;

export function rowsJoinedAt<L extends ValueMap, G extends ValueMap, A extends RowsGiven<L>, B extends RowsGiven<G>>(
  left: A & RowsGiven<L>,
  field: string,
  right: B & RowsGiven<G>,
): RowsJoinedAt<A, B, EntryData<L, EncodedObject<G>>> {
  requireLinkAt(left.rowSchema, field);
  return { of: "rowsJoinedAt", rowSchema: entrySchemaOf(), left, field, right };
}

export function rowsReached<L extends ValueMap, A extends RowsGiven<L>>(
  left: A & RowsGiven<L>,
  field: string,
  reach: JoinReach,
): RowsReached<A, EntryData<L, unknown>> {
  requireLinkAt(left.rowSchema, field);
  return { of: "rowsReached", rowSchema: entrySchemaOf(), left, field, reach };
}

// why: the compiler is told what each side links to, as of the entries of the other joins.
const leftJoinedEntrySchemaOf = <L extends ValueMap, T>(): Schema<LeftJoinedEntryData<L, T>> =>
  leftJoinedEntrySchema as Schema<ValueMap> as Schema<LeftJoinedEntryData<L, T>>;

export function rowsJoinedWhere<L extends ValueMap, G extends ValueMap, A extends RowsGiven<L>, B extends RowsGiven<G>>(
  left: A & RowsGiven<L>,
  right: B & RowsGiven<G>,
  same: FieldsJoined,
): RowsJoinedWhere<A, B, EntryData<L, EncodedObject<G>>> {
  for (const fields of same) requireFieldsJoined(left.rowSchema, right.rowSchema, fields);
  return { of: "rowsJoinedWhere", rowSchema: entrySchemaOf(), left, right, same };
}

export function rowsLeftJoinedWhere<
  L extends ValueMap,
  G extends ValueMap,
  A extends RowsGiven<L>,
  B extends RowsGiven<G>,
>(
  left: A & RowsGiven<L>,
  right: B & RowsGiven<G>,
  same: FieldsJoined,
): RowsLeftJoinedWhere<A, B, LeftJoinedEntryData<L, EncodedObject<G>>> {
  for (const fields of same) requireFieldsJoined(left.rowSchema, right.rowSchema, fields);
  return { of: "rowsLeftJoinedWhere", rowSchema: leftJoinedEntrySchemaOf(), left, right, same };
}

// why: the compiler is told which rows are put in order, and the one schema of ordered rows does not say.
const orderedRowSchemaOf = <F extends ValueMap>(): Schema<OrderedRowData<F>> =>
  orderedRowSchema as Schema<ValueMap> as Schema<OrderedRowData<F>>;

export function rowsOrderedBy<F extends ValueMap, R extends RowsGiven<F>>(
  rows: R & RowsGiven<F>,
  by: readonly OrderingField[],
): RowsOrderedBy<R, OrderedRowData<F>> {
  for (const { field } of by) fieldOf(rows.rowSchema, field);
  return { of: "rowsOrderedBy", rowSchema: orderedRowSchemaOf(), rows, by };
}

export type LinkedByItemsAt<F extends ValueMap, N extends keyof F> = F[N] extends readonly LinkValue<infer T>[]
  ? T
  : unknown;

// why: the compiler is told which rows the items are of and what they link to, and the one schema of items does not say.
const itemSchemaOf = <F extends ValueMap, T>(): Schema<ItemData<F, T>> =>
  itemSchema as Schema<ValueMap> as Schema<ItemData<F, T>>;

export function rowsOfItemsAt<F extends ValueMap, N extends keyof F & string, R extends RowsGiven<F>>(
  rows: R & RowsGiven<F>,
  field: N,
): RowsOfItemsAt<R, ItemData<F, LinkedByItemsAt<F, N>>> {
  requireLinksAt(rows.rowSchema, field);
  return { of: "rowsOfItemsAt", rowSchema: itemSchemaOf(), rows, field };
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
