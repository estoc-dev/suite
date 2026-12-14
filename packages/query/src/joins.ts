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
import { type Blobs, type MemberOf, type Rows, rowsOfSharedSchema } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import { kindOf, type LinkedObjects } from "./linked-objects.ts";
import { inSetOrder, type LinkedValue, linkedValueOf, linkTo } from "./linked-values.ts";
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
  F extends ValueMap,
  R extends Blobs,
> extends DeclaredRows<D> {
  readonly left: Rows<F>;
  readonly right: R;

  constructor(left: Rows<F>, right: R) {
    super();
    this.left = left;
    this.right = right;
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.left.expression, this.right.expression];
  }

  get collectionDependencies(): readonly Blobs[] {
    return [this.left, this.right];
  }

  rowsLinkedAt(field: string): Rows<F> | R | undefined {
    if (field === "left") return this.left;
    return field === "right" ? this.right : undefined;
  }
}

const rowsJoinedAtKind = schema("Rows Joined At", { left: link(), field: string(), right: link() });

class RowsJoinedAt<F extends ValueMap = ValueMap> extends RowsJoined<DataOf<typeof rowsJoinedAtKind>, F, Blobs> {
  readonly of = "rowsJoinedAt";
  readonly field: string;
  readonly object: TypedObject<DataOf<typeof rowsJoinedAtKind>>;

  constructor(left: Rows<F>, field: string, right: Blobs) {
    requireLinkAt(left.rowSchema, field);
    super(left, right);
    this.field = field;
    this.object = encodeObject(rowsJoinedAtKind, {
      left: linkTo(left.expression.object),
      field,
      right: linkTo(right.expression.object),
    });
  }
}

const rowsJoinedAtLinksOfKind = schema("Rows Joined At Links Of", { left: link(), field: string() });

const rowsJoinedAtClosureOfKind = schema("Rows Joined At Closure Of", { left: link(), field: string() });

/**
 * why: no rows stand on the right, as what a row on the left links to tells every link its joined rows
 * reach, and joined rows are kept to the rows of others by joining them at `right`.
 */
abstract class RowsReached<F extends ValueMap> extends DeclaredRows<DataOf<typeof rowsJoinedAtLinksOfKind>> {
  readonly left: Rows<F>;
  readonly field: string;
  readonly object: TypedObject<DataOf<typeof rowsJoinedAtLinksOfKind>>;

  constructor(kind: SchemaObject<DataOf<typeof rowsJoinedAtLinksOfKind>>, left: Rows<F>, field: string) {
    requireLinkAt(left.rowSchema, field);
    super();
    this.left = left;
    this.field = field;
    this.object = encodeObject(kind, { left: linkTo(left.expression.object), field });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.left.expression];
  }

  get collectionDependencies(): readonly Blobs[] {
    return [this.left];
  }

  rowsLinkedAt(field: string): Rows<F> | undefined {
    return field === "left" ? this.left : undefined;
  }
}

class RowsJoinedAtLinksOf<F extends ValueMap = ValueMap> extends RowsReached<F> {
  readonly of = "rowsJoinedAtLinksOf";

  constructor(left: Rows<F>, field: string) {
    super(rowsJoinedAtLinksOfKind, left, field);
  }
}

class RowsJoinedAtClosureOf<F extends ValueMap = ValueMap> extends RowsReached<F> {
  readonly of = "rowsJoinedAtClosureOf";

  constructor(left: Rows<F>, field: string) {
    super(rowsJoinedAtClosureOfKind, left, field);
  }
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

abstract class RowsJoinedBySame<F extends ValueMap, G extends ValueMap> extends RowsJoined<
  DataOf<typeof rowsJoinedWhereKind>,
  F,
  Rows<G>
> {
  readonly same: readonly SameFields[];
  readonly object: TypedObject<DataOf<typeof rowsJoinedWhereKind>>;

  constructor(
    kind: SchemaObject<DataOf<typeof rowsJoinedWhereKind>>,
    left: Rows<F>,
    right: Rows<G>,
    same: readonly SameFields[],
  ) {
    const sameOnce = inSetOrder(same, ({ link }) => link);
    if (sameOnce.length === 0)
      throw new Error("rows are joined where fields hold the same, and no two fields are told here");
    for (const { data } of sameOnce) requireFieldsJoined(left.rowSchema, right.rowSchema, data);
    super(left, right);
    this.same = sameOnce;
    this.object = encodeObject(kind, {
      left: linkTo(left.expression.object),
      right: linkTo(right.expression.object),
      same: setOf(sameOnce.map(linkTo)),
    });
  }

  protected override get linkedValues(): readonly LinkedValue[] {
    return [...super.linkedValues, ...this.same.map(linkedValueOf)];
  }
}

class RowsJoinedWhere<F extends ValueMap = ValueMap, G extends ValueMap = ValueMap> extends RowsJoinedBySame<F, G> {
  readonly of = "rowsJoinedWhere";

  constructor(left: Rows<F>, right: Rows<G>, same: readonly SameFields[]) {
    super(rowsJoinedWhereKind, left, right, same);
  }
}

class RowsLeftJoinedWhere<F extends ValueMap = ValueMap, G extends ValueMap = ValueMap> extends RowsJoinedBySame<F, G> {
  readonly of = "rowsLeftJoinedWhere";

  constructor(left: Rows<F>, right: Rows<G>, same: readonly SameFields[]) {
    super(rowsLeftJoinedWhereKind, left, right, same);
  }
}

export type { RowsJoinedAt, RowsJoinedAtClosureOf, RowsJoinedAtLinksOf, RowsJoinedWhere, RowsLeftJoinedWhere };

const sameFieldsAt = (linked: LinkedObjects, same: readonly LinkValue<unknown>[]): SameFields[] =>
  same.map((sameFields) => linked.objectAt(sameFields, sameFieldsSchema));

export const kindsOfJoinedRows = {
  rowsJoinedAt: kindOf(rowsJoinedAtKind, ({ data }, linked) =>
    rowsOfSharedSchema(
      new RowsJoinedAt(linked.rowsAt(data.left), data.field, linked.collectionAt(data.right)),
      joinedRowSchema,
    ),
  ),
  rowsJoinedAtLinksOf: kindOf(rowsJoinedAtLinksOfKind, ({ data }, linked) =>
    rowsOfSharedSchema(new RowsJoinedAtLinksOf(linked.rowsAt(data.left), data.field), joinedRowSchema),
  ),
  rowsJoinedAtClosureOf: kindOf(rowsJoinedAtClosureOfKind, ({ data }, linked) =>
    rowsOfSharedSchema(new RowsJoinedAtClosureOf(linked.rowsAt(data.left), data.field), joinedRowSchema),
  ),
  rowsJoinedWhere: kindOf(
    rowsJoinedWhereKind,
    ({ data }, linked) =>
      rowsOfSharedSchema(
        new RowsJoinedWhere(linked.rowsAt(data.left), linked.rowsAt(data.right), sameFieldsAt(linked, data.same)),
        joinedRowSchema,
      ),
    [sameFieldsSchema],
  ),
  rowsLeftJoinedWhere: kindOf(
    rowsLeftJoinedWhereKind,
    ({ data }, linked) =>
      rowsOfSharedSchema(
        new RowsLeftJoinedWhere(linked.rowsAt(data.left), linked.rowsAt(data.right), sameFieldsAt(linked, data.same)),
        leftJoinedRowSchema,
      ),
    [sameFieldsSchema],
  ),
};

export const rowsJoinedAt = <F extends ValueMap, R extends Blobs>(
  left: Rows<F>,
  field: string,
  right: R,
): Rows<JoinedRowData<F, MemberOf<R>>> => rowsOfSharedSchema(new RowsJoinedAt(left, field, right), joinedRowSchema);

export const rowsJoinedAtLinksOf = <F extends ValueMap>(
  left: Rows<F>,
  field: string,
): Rows<JoinedRowData<F, unknown>> => rowsOfSharedSchema(new RowsJoinedAtLinksOf(left, field), joinedRowSchema);

export const rowsJoinedAtClosureOf = <F extends ValueMap>(
  left: Rows<F>,
  field: string,
): Rows<JoinedRowData<F, unknown>> => rowsOfSharedSchema(new RowsJoinedAtClosureOf(left, field), joinedRowSchema);

export const rowsJoinedWhere = <F extends ValueMap, G extends ValueMap>(
  left: Rows<F>,
  right: Rows<G>,
  same: readonly SameFields[],
): Rows<JoinedRowData<F, TypedObject<G>>> =>
  rowsOfSharedSchema(new RowsJoinedWhere(left, right, same), joinedRowSchema);

export const rowsLeftJoinedWhere = <F extends ValueMap, G extends ValueMap>(
  left: Rows<F>,
  right: Rows<G>,
  same: readonly SameFields[],
): Rows<LeftJoinedRowData<F, TypedObject<G>>> =>
  rowsOfSharedSchema(new RowsLeftJoinedWhere(left, right, same), leftJoinedRowSchema);
