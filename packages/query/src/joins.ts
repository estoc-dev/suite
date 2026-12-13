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
import { kindOf, LinkedObjects, linkTo, linkToCollection } from "./linked-objects.ts";
import { type FieldJoinedWith, fieldOf, requireLinkAt } from "./row-fields.ts";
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

  constructor(object: TypedObject<D>, linked: LinkedObjects, left: Rows<F>, right: R) {
    super(object, linked);
    this.left = left;
    this.right = right;
  }

  rowsLinkedAt(field: string): Blobs | undefined {
    if (field === "left") return this.left;
    return field === "right" ? this.right : undefined;
  }
}

const rowsJoinedAtKind = schema("Rows Joined At", { left: link(), field: string(), right: link() });

class RowsJoinedAt<F extends ValueMap = ValueMap, R extends Blobs = Blobs> extends RowsJoined<
  DataOf<typeof rowsJoinedAtKind>,
  F,
  R
> {
  readonly of = "rowsJoinedAt";
  readonly given = rowsOfSharedSchema<JoinedRowData<F, MemberOf<R>>>(this, joinedRowSchema);

  constructor(left: Rows<F>, field: string, right: R) {
    super(
      encodeObject(rowsJoinedAtKind, { left: linkToCollection(left), field, right: linkToCollection(right) }),
      new LinkedObjects([left, right]),
      left,
      right,
    );
    requireLinkAt(left.rowSchema, field);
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

  constructor(kind: typeof rowsJoinedAtLinksOfKind, left: Rows<F>, field: string) {
    super(encodeObject(kind, { left: linkToCollection(left), field }), new LinkedObjects([left]));
    this.left = left;
    requireLinkAt(left.rowSchema, field);
  }

  rowsLinkedAt(field: string): Blobs | undefined {
    return field === "left" ? this.left : undefined;
  }
}

class RowsJoinedAtLinksOf<F extends ValueMap = ValueMap> extends RowsReached<F> {
  readonly of = "rowsJoinedAtLinksOf";
  readonly given = rowsOfSharedSchema<JoinedRowData<F, unknown>>(this, joinedRowSchema);

  constructor(left: Rows<F>, field: string) {
    super(rowsJoinedAtLinksOfKind, left, field);
  }
}

class RowsJoinedAtClosureOf<F extends ValueMap = ValueMap> extends RowsReached<F> {
  readonly of = "rowsJoinedAtClosureOf";
  readonly given = rowsOfSharedSchema<JoinedRowData<F, unknown>>(this, joinedRowSchema);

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

/**
 * why: a class with a private field and not the object of the two names, so that an object written out,
 * whose names the types have not held to the fields of each side, is not taken.
 */
export class SameFieldsTold {
  readonly #sameFields: SameFields;

  constructor(sameFields: SameFields) {
    this.#sameFields = sameFields;
  }

  get sameFields(): SameFields {
    return this.#sameFields;
  }
}

/**
 * - why: the variance is written out, since `F` and `G` stand only in the bounds of `same`, which the
 *   compiler does not compare, and a function written for sides of other fields would be taken.
 * - why: `F` is `out`, and the list that a function gives is not held to both sides as the fields that rows
 *   take are, since `Rows` hands `F` on and takes rows of narrower types for rows of wider ones, while two
 *   fields that hold the same hold one type. A function written for wider types is taken, and declaring the
 *   rows refuses two fields it tells that hold two types here.
 */
export class JoinedSides<out F extends ValueMap, in out G extends ValueMap> {
  same<N extends keyof F & string, M extends FieldJoinedWith<G, F[N]>>(field: N, rightField: M): SameFieldsTold {
    return new SameFieldsTold(encodeObject(sameFieldsSchema, { field, rightField }));
  }
}

function requireFieldsJoined(left: SchemaObject, right: SchemaObject, { field, rightField }: SameFields["data"]): void {
  const [type, rightType] = [typeNameOf(fieldOf(left, field)), typeNameOf(fieldOf(right, rightField))];
  if (type !== rightType || !comparedTypes.includes(type))
    throw new Error(
      `a row of ${left.title} holds ${type} under ${field} and one of ${right.title} holds ${rightType} under ${rightField}, and rows are joined where both hold a link, a string, an integer or a boolean`,
    );
}

function sameFieldsAt(same: readonly LinkValue<unknown>[], linked: LinkedObjects): SameFields[] {
  return same.map((sameFields) => linked.objectAt(sameFields, sameFieldsSchema));
}

const rowsJoinedWhereKind = schema("Rows Joined Where", { left: link(), right: link(), same: set(link()) });

const rowsLeftJoinedWhereKind = schema("Rows Left Joined Where", { left: link(), right: link(), same: set(link()) });

abstract class RowsJoinedBySame<F extends ValueMap, G extends ValueMap> extends RowsJoined<
  DataOf<typeof rowsJoinedWhereKind>,
  F,
  Rows<G>
> {
  readonly same: readonly SameFields[];

  constructor(kind: typeof rowsJoinedWhereKind, left: Rows<F>, right: Rows<G>, same: readonly SameFields[]) {
    const object = encodeObject(kind, {
      left: linkToCollection(left),
      right: linkToCollection(right),
      same: setOf(same.map(linkTo)),
    });
    const linked = new LinkedObjects([left, right], same);
    super(object, linked, left, right);
    this.same = sameFieldsAt(object.data.same, linked);
    if (this.same.length === 0)
      throw new Error("rows are joined where fields hold the same, and no two fields are told here");
    for (const { data } of this.same) requireFieldsJoined(left.rowSchema, right.rowSchema, data);
  }
}

class RowsJoinedWhere<F extends ValueMap = ValueMap, G extends ValueMap = ValueMap> extends RowsJoinedBySame<F, G> {
  readonly of = "rowsJoinedWhere";
  readonly given = rowsOfSharedSchema<JoinedRowData<F, TypedObject<G>>>(this, joinedRowSchema);

  constructor(left: Rows<F>, right: Rows<G>, same: readonly SameFields[]) {
    super(rowsJoinedWhereKind, left, right, same);
  }
}

class RowsLeftJoinedWhere<F extends ValueMap = ValueMap, G extends ValueMap = ValueMap> extends RowsJoinedBySame<F, G> {
  readonly of = "rowsLeftJoinedWhere";
  readonly given = rowsOfSharedSchema<LeftJoinedRowData<F, TypedObject<G>>>(this, leftJoinedRowSchema);

  constructor(left: Rows<F>, right: Rows<G>, same: readonly SameFields[]) {
    super(rowsLeftJoinedWhereKind, left, right, same);
  }
}

export type { RowsJoinedAt, RowsJoinedAtClosureOf, RowsJoinedAtLinksOf, RowsJoinedWhere, RowsLeftJoinedWhere };

export const kindsOfJoinedRows = {
  rowsJoinedAt: kindOf(
    rowsJoinedAtKind,
    ({ data }, linked) => new RowsJoinedAt(linked.rowsAt(data.left), data.field, linked.collectionAt(data.right)),
  ),
  rowsJoinedAtLinksOf: kindOf(
    rowsJoinedAtLinksOfKind,
    ({ data }, linked) => new RowsJoinedAtLinksOf(linked.rowsAt(data.left), data.field),
  ),
  rowsJoinedAtClosureOf: kindOf(
    rowsJoinedAtClosureOfKind,
    ({ data }, linked) => new RowsJoinedAtClosureOf(linked.rowsAt(data.left), data.field),
  ),
  rowsJoinedWhere: kindOf(
    rowsJoinedWhereKind,
    ({ data }, linked) =>
      new RowsJoinedWhere(linked.rowsAt(data.left), linked.rowsAt(data.right), sameFieldsAt(data.same, linked)),
    [sameFieldsSchema],
  ),
  rowsLeftJoinedWhere: kindOf(
    rowsLeftJoinedWhereKind,
    ({ data }, linked) =>
      new RowsLeftJoinedWhere(linked.rowsAt(data.left), linked.rowsAt(data.right), sameFieldsAt(data.same, linked)),
    [sameFieldsSchema],
  ),
};

export const rowsJoinedAt = <F extends ValueMap, R extends Blobs>(
  left: Rows<F>,
  field: string,
  right: R,
): RowsJoinedAt<F, R> => new RowsJoinedAt(left, field, right);

export const rowsJoinedAtLinksOf = <F extends ValueMap>(left: Rows<F>, field: string): RowsJoinedAtLinksOf<F> =>
  new RowsJoinedAtLinksOf(left, field);

export const rowsJoinedAtClosureOf = <F extends ValueMap>(left: Rows<F>, field: string): RowsJoinedAtClosureOf<F> =>
  new RowsJoinedAtClosureOf(left, field);

export const rowsJoinedWhere = <F extends ValueMap, G extends ValueMap>(
  left: Rows<F>,
  right: Rows<G>,
  same: readonly SameFields[],
): RowsJoinedWhere<F, G> => new RowsJoinedWhere(left, right, same);

export const rowsLeftJoinedWhere = <F extends ValueMap, G extends ValueMap>(
  left: Rows<F>,
  right: Rows<G>,
  same: readonly SameFields[],
): RowsLeftJoinedWhere<F, G> => new RowsLeftJoinedWhere(left, right, same);
