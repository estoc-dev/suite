import {
  encodeObject,
  type LinkValue,
  type SchemaObject,
  setOf,
  type TypedObject,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, optional, schema, set, string } from "@estoc/schema";
import { DeclaredRows, kindOfRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { LinkedObjects, linkTo } from "./linked-objects.ts";
import { rowMembersOf, rowSchemaOf } from "./members.ts";
import { fieldOf, requireLinkAt } from "./row-fields.ts";
import { comparedTypes } from "./value-objects.ts";

/**
 * why: one schema for the rows of every join, as a schema says that a field holds a link and not
 * what the link leads to. Which rows are on each side is told by the expression and by the types.
 */
export const joinedRowSchema = schema("Joined Row", { left: link(), right: link() });

export type JoinedRowData<L extends ValueMap = ValueMap, T = TypedObject> = {
  readonly left: LinkValue<TypedObject<L>>;
  readonly right: LinkValue<T>;
};

abstract class RowsJoined<
  D extends ValueMap & { readonly left: LinkValue<unknown>; readonly right: LinkValue<unknown> },
> extends DeclaredRows<D> {
  readonly left: RowsExpression;
  readonly right: RowsExpression;

  constructor(object: TypedObject<D>, linked: LinkedObjects) {
    super(object, linked);
    this.left = linked.rowsAt(object.data.left);
    this.right = linked.rowsAt(object.data.right);
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    if (field === "left") return this.left;
    return field === "right" ? this.right : undefined;
  }
}

const rowsJoinedAtKind = schema("Rows Joined At", { left: link(), field: string(), right: link() });

class RowsJoinedAt extends RowsJoined<DataOf<typeof rowsJoinedAtKind>> {
  readonly of = "rowsJoinedAt";
  readonly members = rowMembersOf(joinedRowSchema);

  constructor(object: TypedObject<DataOf<typeof rowsJoinedAtKind>>, linked: LinkedObjects) {
    super(object, linked);
    requireLinkAt(rowSchemaOf(this.left.members), object.data.field);
  }
}

const rowsJoinedAtLinksOfKind = schema("Rows Joined At Links Of", { left: link(), field: string() });

const rowsJoinedAtClosureOfKind = schema("Rows Joined At Closure Of", { left: link(), field: string() });

/**
 * why: no rows stand on the right, as what a row on the left links to tells every link its joined rows
 * reach, and joined rows are kept to the rows of others by joining them at `right`.
 */
abstract class RowsReached extends DeclaredRows<DataOf<typeof rowsJoinedAtLinksOfKind>> {
  readonly left: RowsExpression;
  readonly members = rowMembersOf(joinedRowSchema);

  constructor(object: TypedObject<DataOf<typeof rowsJoinedAtLinksOfKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.left = linked.rowsAt(object.data.left);
    requireLinkAt(rowSchemaOf(this.left.members), object.data.field);
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    return field === "left" ? this.left : undefined;
  }
}

class RowsJoinedAtLinksOf extends RowsReached {
  readonly of = "rowsJoinedAtLinksOf";
}

class RowsJoinedAtClosureOf extends RowsReached {
  readonly of = "rowsJoinedAtClosureOf";
}

/**
 * why: a schema of its own, since each row on the left gives a joined row whether or not a row on the right
 * holds the same, and so `right` is left out where none does.
 */
export const leftJoinedRowSchema = schema("Left Joined Row", { left: link(), right: optional(link()) });

export type LeftJoinedRowData<L extends ValueMap = ValueMap, T = TypedObject> = {
  readonly left: LinkValue<TypedObject<L>>;
  readonly right?: LinkValue<T>;
};

const sameFieldsSchema = schema("Same Fields", { field: string(), rightField: string() });

export type SameFields = TypedObject<DataOf<typeof sameFieldsSchema>>;

export const fieldsHoldingSame = (field: string, rightField: string): SameFields =>
  encodeObject(sameFieldsSchema, { field, rightField });

function requireFieldsJoined(left: SchemaObject, right: SchemaObject, { field, rightField }: SameFields["data"]): void {
  const [type, rightType] = [typeNameOf(fieldOf(left, field)), typeNameOf(fieldOf(right, rightField))];
  if (type !== rightType || !comparedTypes.includes(type))
    throw new Error(
      `a row of ${left.title} holds ${type} under ${field} and one of ${right.title} holds ${rightType} under ${rightField}, and rows are joined where both hold a link, a string, an integer or a boolean`,
    );
}

const rowsJoinedWhereKind = schema("Rows Joined Where", { left: link(), right: link(), same: set(link()) });

const rowsLeftJoinedWhereKind = schema("Rows Left Joined Where", { left: link(), right: link(), same: set(link()) });

abstract class RowsJoinedBySame extends RowsJoined<DataOf<typeof rowsJoinedWhereKind>> {
  readonly same: readonly SameFields[];

  constructor(object: TypedObject<DataOf<typeof rowsJoinedWhereKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.same = object.data.same.map((sameFields) => linked.objectAt(sameFields, sameFieldsSchema));
    if (this.same.length === 0)
      throw new Error("rows are joined where fields hold the same, and no two fields are told here");
    const [left, right] = [rowSchemaOf(this.left.members), rowSchemaOf(this.right.members)];
    for (const { data } of this.same) requireFieldsJoined(left, right, data);
  }
}

class RowsJoinedWhere extends RowsJoinedBySame {
  readonly of = "rowsJoinedWhere";
  readonly members = rowMembersOf(joinedRowSchema);
}

class RowsLeftJoinedWhere extends RowsJoinedBySame {
  readonly of = "rowsLeftJoinedWhere";
  readonly members = rowMembersOf(leftJoinedRowSchema);
}

export type { RowsJoinedAt, RowsJoinedAtClosureOf, RowsJoinedAtLinksOf, RowsJoinedWhere, RowsLeftJoinedWhere };

export const kindsOfJoinedRows = {
  rowsJoinedAt: kindOfRows(rowsJoinedAtKind, RowsJoinedAt),
  rowsJoinedAtLinksOf: kindOfRows(rowsJoinedAtLinksOfKind, RowsJoinedAtLinksOf),
  rowsJoinedAtClosureOf: kindOfRows(rowsJoinedAtClosureOfKind, RowsJoinedAtClosureOf),
  rowsJoinedWhere: kindOfRows(rowsJoinedWhereKind, RowsJoinedWhere, [sameFieldsSchema]),
  rowsLeftJoinedWhere: kindOfRows(rowsLeftJoinedWhereKind, RowsLeftJoinedWhere, [sameFieldsSchema]),
};

export function rowsJoinedAt(left: RowsExpression, field: string, right: RowsExpression): RowsJoinedAt {
  return new RowsJoinedAt(
    encodeObject(rowsJoinedAtKind, { left: linkTo(left.object), field, right: linkTo(right.object) }),
    new LinkedObjects([left, right]),
  );
}

export function rowsJoinedAtLinksOf(left: RowsExpression, field: string): RowsJoinedAtLinksOf {
  return new RowsJoinedAtLinksOf(
    encodeObject(rowsJoinedAtLinksOfKind, { left: linkTo(left.object), field }),
    new LinkedObjects([left]),
  );
}

export function rowsJoinedAtClosureOf(left: RowsExpression, field: string): RowsJoinedAtClosureOf {
  return new RowsJoinedAtClosureOf(
    encodeObject(rowsJoinedAtClosureOfKind, { left: linkTo(left.object), field }),
    new LinkedObjects([left]),
  );
}

const sidesJoinedBy = (left: RowsExpression, right: RowsExpression, same: readonly SameFields[]) => ({
  left: linkTo(left.object),
  right: linkTo(right.object),
  same: setOf(same.map(linkTo)),
});

export function rowsJoinedWhere(
  left: RowsExpression,
  right: RowsExpression,
  same: readonly SameFields[],
): RowsJoinedWhere {
  return new RowsJoinedWhere(
    encodeObject(rowsJoinedWhereKind, sidesJoinedBy(left, right, same)),
    new LinkedObjects([left, right], same),
  );
}

export function rowsLeftJoinedWhere(
  left: RowsExpression,
  right: RowsExpression,
  same: readonly SameFields[],
): RowsLeftJoinedWhere {
  return new RowsLeftJoinedWhere(
    encodeObject(rowsLeftJoinedWhereKind, sidesJoinedBy(left, right, same)),
    new LinkedObjects([left, right], same),
  );
}
