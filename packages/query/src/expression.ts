import {
  type Field,
  hasLoneSurrogate,
  isInteger,
  LinkValue,
  type Schema,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";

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

export type ComparedValue = LinkValue<unknown> | string | number | boolean;

export interface RowsWhere<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsWhere";
  readonly rows: R;
  readonly field: string;
  readonly value: ComparedValue;
}

export type TakenValue = { readonly take: "field"; readonly name: string } | { readonly take: "link" };

export type TakenField = readonly [rowField: string, taken: TakenValue];

export interface RowsTaking<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsTaking";
  readonly rows: R;
  readonly taken: readonly TakenField[];
}

export type MembersExpression = HeldBlobs | LinksAt<RowsExpression>;

/**
 * must: one is made by what this module gives alone, which holds each field named to the rows read,
 * since a queryable may read it without checking them again.
 */
export type RowsExpression<F extends ValueMap = ValueMap> =
  | RowsOfSchema<MembersExpression, F>
  | RowsWhere<RowsExpression, F>
  | RowsTaking<RowsExpression, F>;

export function fieldOf({ document }: Schema, name: string): Field {
  const field = Object.hasOwn(document.fields, name) ? document.fields[name] : undefined;
  if (field === undefined) throw new Error(`a row of ${document.title} has no field ${name}`);
  return field;
}

export function requireFields(rowSchema: Schema, names: readonly string[]): void {
  for (const name of names) fieldOf(rowSchema, name);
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

export const rowsOfSchema = <M, F extends ValueMap>(members: M, rowSchema: Schema<F>): RowsOfSchema<M, F> => ({
  of: "rowsOf",
  members,
  rowSchema,
});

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
