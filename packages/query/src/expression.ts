import {
  type EncodedObject,
  encodedOrderOf,
  type Field,
  hasLoneSurrogate,
  isInteger,
  LinkValue,
  type Schema,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import { link, schema } from "@estoc/schema";
import type { FunctionName, NamedFunction } from "./named-function.ts";

export interface RowsGiven<F extends ValueMap = ValueMap> {
  readonly rowSchema: Schema<F>;
}

export interface HeldBlobs {
  readonly of: "blobs";
}

/**
 * why: what an expression reads is a parameter of it and not one of the expressions below, so a
 * queryable that reads more kinds of them than are declared here puts these among its own.
 */
export interface LinksAt<R> {
  readonly of: "linksAt";
  readonly rows: R;
  readonly field: string;
}

export interface RowsOfSchema<M, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOf";
  readonly members: M;
}

/**
 * why: the function is told by its name alone, so an expression is data, and a queryable that runs
 * functions looks the name up among those it was given.
 */
export interface RowsOfFunction<M, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOfFunction";
  readonly members: M;
  readonly name: FunctionName;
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

export type JoinReach = "itself" | "links" | "closure";

/**
 * why: what stands on the right is a parameter apart from the rows, since an entry is given of any
 * member there and not of a row alone.
 */
export interface RowsJoinedAt<R, M, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsJoinedAt";
  readonly left: R;
  readonly field: string;
  readonly reach: JoinReach;
  readonly right: M;
}

export type MembersExpression = HeldBlobs | LinksAt<RowsExpression>;

/**
 * must: one is made by what this module gives alone, which holds each field named to the rows read,
 * since a queryable may read it without checking them again.
 */
export type RowsExpression<F extends ValueMap = ValueMap> =
  | RowsOfSchema<MembersExpression, F>
  | RowsOfFunction<MembersExpression, F>
  | RowsWhere<RowsExpression, F>
  | RowsTaking<RowsExpression, F>
  | RowsUnion<RowsExpression, F>
  | RowsJoinedAt<RowsExpression, RowsExpression | MembersExpression, F>;

type RowsOfAnyKind = RowsGiven & { readonly of: string };

/**
 * - why: the rows linked to are told as any rows of the tree. Were their type inferred of the rows given,
 *   a side of a join would be told to be of the kind of the rows compared over that join.
 * - why: a queryable may put kinds of its own among those declared here, and of the rows of such a tree
 *   no more is told than the schema they give.
 * - must: such a queryable gives no kind of its own a name declared here, and makes the kinds declared
 *   here by what this module gives, which holds the rows they read to give a schema.
 * - must: of what such a queryable lets stand on the right of a join, the rows alone hold a `rowSchema`.
 */
export function rowsLinkedAt(rows: RowsExpression, field: string): RowsExpression | undefined;
export function rowsLinkedAt(rows: RowsOfAnyKind, field: string): RowsGiven | undefined;
export function rowsLinkedAt(rows: RowsOfAnyKind, field: string): RowsGiven | undefined {
  switch (rows.of) {
    case "rowsJoinedAt": {
      const { left, right } = rows as RowsJoinedAt<RowsOfAnyKind, object>;
      if (field === "left") return left;
      return field === "right" && "rowSchema" in right ? (right as RowsGiven) : undefined;
    }
    case "rowsWhere":
      return rowsLinkedAt((rows as RowsWhere<RowsOfAnyKind>).rows, field);
    default:
      return undefined;
  }
}

export function fieldOf({ document }: Schema, name: string): Field {
  const field = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
  if (field === undefined) throw new Error(`a row of ${document.title} has no field ${name}`);
  return field;
}

export function fieldsOrderingRows(rowSchema: Schema, by: readonly string[]): string[] {
  for (const name of by) fieldOf(rowSchema, name);
  const others = Object.keys(rowSchema.document.fields).filter((name) => !by.includes(name));
  // why: put in order here, as a document lists the names that are digits before the others.
  return [...by, ...others.toSorted(encodedOrderOf)];
}

export function requireLinkAt({ document }: Schema, name: string): void {
  const field = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
  if (field?.type !== "link" || field.optional === true)
    throw new Error(`a row of ${document.title} may hold no link under ${name}`);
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
    return this.#taking(rowField, { take: "fieldAt", link, name: field }, fieldRead);
  }

  takingLink(rowField: string): TakenFields<R, G> {
    return this.#taking(rowField, { take: "link" }, { type: "link" });
  }

  rowsExpression(): RowsTaking<R, G> {
    const { title, fields } = this.#rowSchema.document;
    const untold = Object.keys(fields).filter((name) => !this.#isTold(name));
    if (untold.length > 0) throw new Error(`rows of ${title} are not told what they take for ${untold.join(", ")}`);
    if (this.#fields.length === 0) throw new Error(`rows of ${title} take no field, and so read nothing`);
    return { of: "rowsTaking", rows: this.#rowsRead, rowSchema: this.#rowSchema, taken: this.#fields };
  }

  #told(rowField: string): string {
    return `the field ${rowField} of ${this.#rowSchema.document.title}`;
  }

  #fieldTakenOf({ rowSchema }: RowsGiven, rowField: string, field: string): Field {
    const fieldRead = fieldOf(rowSchema, field);
    // why: what a row takes of a field that the row it is taken of left out is not settled.
    if (fieldRead.optional === true)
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

export const rowsOfSchema = <M, F extends ValueMap>(members: M, rowSchema: Schema<F>): RowsOfSchema<M, F> => ({
  of: "rowsOf",
  members,
  rowSchema,
});

export const rowsOfFunction = <M, F extends ValueMap>(
  members: M,
  { name, rows }: NamedFunction<F>,
): RowsOfFunction<M, F> => ({ of: "rowsOfFunction", members, name, rowSchema: rows });

export function linksAt<R extends RowsGiven>(rows: R, field: string): LinksAt<R> {
  requireLinkAt(rows.rowSchema, field);
  return { of: "linksAt", rows, field };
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

export type MemberOf<M> = M extends RowsGiven<infer G> ? EncodedObject<G> : unknown;

export function rowsJoinedAt<L extends ValueMap, A extends RowsGiven<L>, M extends object>(
  left: A & RowsGiven<L>,
  field: string,
  reach: JoinReach,
  right: M,
): RowsJoinedAt<A, M, EntryData<L, MemberOf<M>>> {
  requireLinkAt(left.rowSchema, field);
  return { of: "rowsJoinedAt", rowSchema: entrySchemaOf(), left, field, reach, right };
}
