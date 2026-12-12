import { type EncodedObject, type LinkValue, type SchemaObject, typeNameOf, type ValueMap } from "@estoc/object";
import { link, optional, schema } from "@estoc/schema";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { comparedTypes, fieldOf, requireLinkAt, sharedRowSchema } from "./row-fields.ts";

/**
 * why: one schema for the rows of every join, as a schema says that a field holds a link and not
 * what the link leads to. Which rows are on each side is told by the expression and by the types.
 */
export const joinedRowSchema = schema("Joined Row", { left: link(), right: link() });

export type JoinedRowData<L extends ValueMap = ValueMap, T = EncodedObject> = {
  readonly left: LinkValue<EncodedObject<L>>;
  readonly right: LinkValue<T>;
};

abstract class RowsJoined<F extends ValueMap> extends DeclaredRows<F> {
  readonly left: RowsExpression;
  readonly right: RowsExpression;
  readonly rowSchema: SchemaObject<F>;

  constructor(rowSchema: SchemaObject<F>, left: RowsExpression, right: RowsExpression) {
    super([left, right]);
    this.rowSchema = rowSchema;
    this.left = left;
    this.right = right;
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    if (field === "left") return this.left;
    return field === "right" ? this.right : undefined;
  }
}

class RowsJoinedAt<F extends ValueMap = ValueMap> extends RowsJoined<F> {
  readonly of = "rowsJoinedAt";
  readonly field: string;

  constructor(rowSchema: SchemaObject<F>, left: RowsExpression, field: string, right: RowsExpression) {
    super(rowSchema, left, right);
    this.field = field;
  }
}

export type JoinReach = "links" | "closure";

/**
 * why: no rows stand on the right, as what a row on the left links to tells every link its joined rows
 * reach, and joined rows are kept to the rows of others by joining them at `right`.
 */
class RowsReached<F extends ValueMap = ValueMap> extends DeclaredRows<F> {
  readonly of = "rowsReached";
  readonly left: RowsExpression;
  readonly field: string;
  readonly reach: JoinReach;
  readonly rowSchema: SchemaObject<F>;

  constructor(rowSchema: SchemaObject<F>, left: RowsExpression, field: string, reach: JoinReach) {
    super([left]);
    this.rowSchema = rowSchema;
    this.left = left;
    this.field = field;
    this.reach = reach;
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    return field === "left" ? this.left : undefined;
  }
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

class RowsJoinedWhere<F extends ValueMap = ValueMap> extends RowsJoined<F> {
  readonly of = "rowsJoinedWhere";
  readonly same: FieldsJoined;

  constructor(rowSchema: SchemaObject<F>, left: RowsExpression, right: RowsExpression, same: FieldsJoined) {
    super(rowSchema, left, right);
    this.same = same;
  }
}

class RowsLeftJoinedWhere<F extends ValueMap = ValueMap> extends RowsJoined<F> {
  readonly of = "rowsLeftJoinedWhere";
  readonly same: FieldsJoined;

  constructor(rowSchema: SchemaObject<F>, left: RowsExpression, right: RowsExpression, same: FieldsJoined) {
    super(rowSchema, left, right);
    this.same = same;
  }
}

export type { RowsJoinedAt, RowsJoinedWhere, RowsLeftJoinedWhere, RowsReached };

function requireFieldsJoined(left: SchemaObject, right: SchemaObject, [field, rightField]: SameFields): void {
  const [type, rightType] = [typeNameOf(fieldOf(left, field)), typeNameOf(fieldOf(right, rightField))];
  if (type !== rightType || !comparedTypes.includes(type))
    throw new Error(
      `a row of ${left.title} holds ${type} under ${field} and one of ${right.title} holds ${rightType} under ${rightField}, and rows are joined where both hold a link, a string, an integer or a boolean`,
    );
}

export function rowsJoinedAt<L extends ValueMap, G extends ValueMap>(
  left: RowsExpression<L>,
  field: string,
  right: RowsExpression<G>,
): RowsJoinedAt<JoinedRowData<L, EncodedObject<G>>> {
  requireLinkAt(left.rowSchema, field);
  return new RowsJoinedAt(sharedRowSchema(joinedRowSchema), left, field, right);
}

export function rowsReached<L extends ValueMap>(
  left: RowsExpression<L>,
  field: string,
  reach: JoinReach,
): RowsReached<JoinedRowData<L, unknown>> {
  requireLinkAt(left.rowSchema, field);
  return new RowsReached(sharedRowSchema(joinedRowSchema), left, field, reach);
}

export function rowsJoinedWhere<L extends ValueMap, G extends ValueMap>(
  left: RowsExpression<L>,
  right: RowsExpression<G>,
  same: FieldsJoined,
): RowsJoinedWhere<JoinedRowData<L, EncodedObject<G>>> {
  for (const fields of same) requireFieldsJoined(left.rowSchema, right.rowSchema, fields);
  return new RowsJoinedWhere(sharedRowSchema(joinedRowSchema), left, right, same);
}

export function rowsLeftJoinedWhere<L extends ValueMap, G extends ValueMap>(
  left: RowsExpression<L>,
  right: RowsExpression<G>,
  same: FieldsJoined,
): RowsLeftJoinedWhere<LeftJoinedRowData<L, EncodedObject<G>>> {
  for (const fields of same) requireFieldsJoined(left.rowSchema, right.rowSchema, fields);
  return new RowsLeftJoinedWhere(sharedRowSchema(leftJoinedRowSchema), left, right, same);
}
