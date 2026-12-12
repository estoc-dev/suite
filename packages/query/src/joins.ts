import { type EncodedObject, type LinkValue, type SchemaObject, typeNameOf, type ValueMap } from "@estoc/object";
import { link, optional, schema } from "@estoc/schema";
import { comparedTypes, fieldOf, requireLinkAt } from "./row-fields.ts";
import type { RowsGiven } from "./rows-given.ts";

/**
 * why: one schema for the rows of every join, as a schema says that a field holds a link and not
 * what the link leads to. Which rows are on each side is told by the expression and by the types.
 */
export const joinedRowSchema = schema("Joined Row", { left: link(), right: link() });

export type JoinedRowData<L extends ValueMap = ValueMap, T = EncodedObject> = {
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
 * why: no rows stand on the right, as what a row on the left links to tells every link its joined rows
 * reach, and joined rows are kept to the rows of others by joining them at `right`.
 */
export interface RowsReached<R, F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsReached";
  readonly left: R;
  readonly field: string;
  readonly reach: JoinReach;
}

/**
 * why: a schema of its own, since each row on the left gives a joined row whether or not a row on the right
 * holds the same, and so `right` is left out where none does.
 */
export const leftJoinedRowSchema = schema("Left Joined Row", { left: link(), right: optional(link()) });

export type LeftJoinedRowData<L extends ValueMap = ValueMap, T = EncodedObject> = {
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

function requireFieldsJoined(left: SchemaObject, right: SchemaObject, [field, rightField]: SameFields): void {
  const [type, rightType] = [typeNameOf(fieldOf(left, field)), typeNameOf(fieldOf(right, rightField))];
  if (type !== rightType || !comparedTypes.includes(type))
    throw new Error(
      `a row of ${left.title} holds ${type} under ${field} and one of ${right.title} holds ${rightType} under ${rightField}, and rows are joined where both hold a link, a string, an integer or a boolean`,
    );
}

// why: the compiler is told what each side links to, and the one schema of joined rows says it of neither.
const joinedRowSchemaOf = <L extends ValueMap, T>(): SchemaObject<JoinedRowData<L, T>> =>
  joinedRowSchema as SchemaObject<ValueMap> as SchemaObject<JoinedRowData<L, T>>;

export function rowsJoinedAt<L extends ValueMap, G extends ValueMap, A extends RowsGiven<L>, B extends RowsGiven<G>>(
  left: A & RowsGiven<L>,
  field: string,
  right: B & RowsGiven<G>,
): RowsJoinedAt<A, B, JoinedRowData<L, EncodedObject<G>>> {
  requireLinkAt(left.rowSchema, field);
  return { of: "rowsJoinedAt", rowSchema: joinedRowSchemaOf(), left, field, right };
}

export function rowsReached<L extends ValueMap, A extends RowsGiven<L>>(
  left: A & RowsGiven<L>,
  field: string,
  reach: JoinReach,
): RowsReached<A, JoinedRowData<L, unknown>> {
  requireLinkAt(left.rowSchema, field);
  return { of: "rowsReached", rowSchema: joinedRowSchemaOf(), left, field, reach };
}

// why: the compiler is told what each side links to, as of the joined rows of the other joins.
const leftJoinedRowSchemaOf = <L extends ValueMap, T>(): SchemaObject<LeftJoinedRowData<L, T>> =>
  leftJoinedRowSchema as SchemaObject<ValueMap> as SchemaObject<LeftJoinedRowData<L, T>>;

export function rowsJoinedWhere<L extends ValueMap, G extends ValueMap, A extends RowsGiven<L>, B extends RowsGiven<G>>(
  left: A & RowsGiven<L>,
  right: B & RowsGiven<G>,
  same: FieldsJoined,
): RowsJoinedWhere<A, B, JoinedRowData<L, EncodedObject<G>>> {
  for (const fields of same) requireFieldsJoined(left.rowSchema, right.rowSchema, fields);
  return { of: "rowsJoinedWhere", rowSchema: joinedRowSchemaOf(), left, right, same };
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
): RowsLeftJoinedWhere<A, B, LeftJoinedRowData<L, EncodedObject<G>>> {
  for (const fields of same) requireFieldsJoined(left.rowSchema, right.rowSchema, fields);
  return { of: "rowsLeftJoinedWhere", rowSchema: leftJoinedRowSchemaOf(), left, right, same };
}
