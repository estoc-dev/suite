import { type EncodedObject, type LinkValue, type Schema, typeNameOf, type ValueMap } from "@estoc/object";
import { link, optional, schema } from "@estoc/schema";
import { comparedTypes, fieldOf, requireLinkAt } from "./row-fields.ts";
import type { RowsGiven } from "./rows-given.ts";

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

function requireFieldsJoined(left: Schema, right: Schema, [field, rightField]: SameFields): void {
  const [type, rightType] = [typeNameOf(fieldOf(left, field)), typeNameOf(fieldOf(right, rightField))];
  // why: a link is kept otherwise under a field that takes any value than under one that takes a link, so the two are not compared.
  if (type !== rightType || !(type === "any" || comparedTypes.includes(type)))
    throw new Error(
      `a row of ${left.document.title} holds ${type} under ${field} and one of ${right.document.title} holds ${rightType} under ${rightField}, and rows are joined where both hold a link, a string, an integer, a boolean or a value of any type`,
    );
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
