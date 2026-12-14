import {
  encodeObject,
  type LinkValue,
  type Reader,
  type SchemaObject,
  setOf,
  type TypedObject,
  typeNameOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, optional, schema, set, string } from "@estoc/schema";
import { type Blobs, type MemberOf, type Rows, rowsOfSharedSchema } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import { inSetOrder, type LinkedValue, linkedValueOf, linkTo } from "./linked-values.ts";
import { fieldOf, requireLinkAt } from "./row-fields.ts";
import { objectAt, rowsAt, rowsDeclaredAt } from "./rows-declared-at.ts";
import { comparedTypes } from "./value-objects.ts";

/**
 * why: one schema for the rows of every join, as a schema says that a field holds a link and not
 * what the link leads to. Which rows are on each side is told by the formula and by the types.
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
    return [this.left.formula, this.right.formula];
  }

  get collectionDependencies(): readonly Blobs[] {
    return [this.left, this.right];
  }

  rowsLinkedAt(field: string): Rows<F> | R | undefined {
    if (field === "left") return this.left;
    return field === "right" ? this.right : undefined;
  }
}

class RowsJoinedAt<F extends ValueMap = ValueMap> extends RowsJoined<DataOf<typeof RowsJoinedAt.schema>, F, Blobs> {
  static readonly schema = schema("Rows Joined At", { left: link(), field: string(), right: link() });

  static async read({ data }: RowsJoinedAt["object"], reader: Reader): Promise<Rows<JoinedRowData>> {
    return rowsOfSharedSchema(
      new RowsJoinedAt(await rowsAt(reader, data.left.link), data.field, await rowsDeclaredAt(reader, data.right.link)),
      joinedRowSchema,
    );
  }

  readonly of = "rowsJoinedAt";
  readonly field: string;
  readonly object: TypedObject<DataOf<typeof RowsJoinedAt.schema>>;

  constructor(left: Rows<F>, field: string, right: Blobs) {
    requireLinkAt(left.rowSchema, field);
    super(left, right);
    this.field = field;
    this.object = encodeObject(RowsJoinedAt.schema, {
      left: linkTo(left.formula.object),
      field,
      right: linkTo(right.formula.object),
    });
  }
}

/**
 * why: no rows stand on the right, as what a row on the left links to tells every link its joined rows
 * reach, and joined rows are kept to the rows of others by joining them at `right`.
 */
abstract class RowsReached<F extends ValueMap> extends DeclaredRows<DataOf<typeof RowsJoinedAtLinksOf.schema>> {
  readonly left: Rows<F>;
  readonly field: string;
  readonly object: TypedObject<DataOf<typeof RowsJoinedAtLinksOf.schema>>;

  constructor(objectSchema: SchemaObject<DataOf<typeof RowsJoinedAtLinksOf.schema>>, left: Rows<F>, field: string) {
    requireLinkAt(left.rowSchema, field);
    super();
    this.left = left;
    this.field = field;
    this.object = encodeObject(objectSchema, { left: linkTo(left.formula.object), field });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.left.formula];
  }

  get collectionDependencies(): readonly Blobs[] {
    return [this.left];
  }

  rowsLinkedAt(field: string): Rows<F> | undefined {
    return field === "left" ? this.left : undefined;
  }
}

class RowsJoinedAtLinksOf<F extends ValueMap = ValueMap> extends RowsReached<F> {
  static readonly schema = schema("Rows Joined At Links Of", { left: link(), field: string() });

  static async read({ data }: RowsJoinedAtLinksOf["object"], reader: Reader): Promise<Rows<JoinedRowData>> {
    return rowsOfSharedSchema(
      new RowsJoinedAtLinksOf(await rowsAt(reader, data.left.link), data.field),
      joinedRowSchema,
    );
  }

  readonly of = "rowsJoinedAtLinksOf";

  constructor(left: Rows<F>, field: string) {
    super(RowsJoinedAtLinksOf.schema, left, field);
  }
}

class RowsJoinedAtClosureOf<F extends ValueMap = ValueMap> extends RowsReached<F> {
  static readonly schema = schema("Rows Joined At Closure Of", { left: link(), field: string() });

  static async read({ data }: RowsJoinedAtClosureOf["object"], reader: Reader): Promise<Rows<JoinedRowData>> {
    return rowsOfSharedSchema(
      new RowsJoinedAtClosureOf(await rowsAt(reader, data.left.link), data.field),
      joinedRowSchema,
    );
  }

  readonly of = "rowsJoinedAtClosureOf";

  constructor(left: Rows<F>, field: string) {
    super(RowsJoinedAtClosureOf.schema, left, field);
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

abstract class RowsJoinedBySame<F extends ValueMap, G extends ValueMap> extends RowsJoined<
  DataOf<typeof RowsJoinedWhere.schema>,
  F,
  Rows<G>
> {
  readonly same: readonly SameFields[];
  readonly object: TypedObject<DataOf<typeof RowsJoinedWhere.schema>>;

  constructor(
    objectSchema: SchemaObject<DataOf<typeof RowsJoinedWhere.schema>>,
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
    this.object = encodeObject(objectSchema, {
      left: linkTo(left.formula.object),
      right: linkTo(right.formula.object),
      same: setOf(sameOnce.map(linkTo)),
    });
  }

  protected override get linkedValues(): readonly LinkedValue[] {
    return [...super.linkedValues, ...this.same.map(linkedValueOf)];
  }
}

class RowsJoinedWhere<F extends ValueMap = ValueMap, G extends ValueMap = ValueMap> extends RowsJoinedBySame<F, G> {
  static readonly schema = schema("Rows Joined Where", { left: link(), right: link(), same: set(link()) });

  static async read({ data }: RowsJoinedWhere["object"], reader: Reader): Promise<Rows<JoinedRowData>> {
    return rowsOfSharedSchema(
      new RowsJoinedWhere(
        await rowsAt(reader, data.left.link),
        await rowsAt(reader, data.right.link),
        await sameFieldsAt(reader, data.same),
      ),
      joinedRowSchema,
    );
  }

  readonly of = "rowsJoinedWhere";

  constructor(left: Rows<F>, right: Rows<G>, same: readonly SameFields[]) {
    super(RowsJoinedWhere.schema, left, right, same);
  }
}

class RowsLeftJoinedWhere<F extends ValueMap = ValueMap, G extends ValueMap = ValueMap> extends RowsJoinedBySame<F, G> {
  static readonly schema = schema("Rows Left Joined Where", { left: link(), right: link(), same: set(link()) });

  static async read({ data }: RowsLeftJoinedWhere["object"], reader: Reader): Promise<Rows<LeftJoinedRowData>> {
    return rowsOfSharedSchema(
      new RowsLeftJoinedWhere(
        await rowsAt(reader, data.left.link),
        await rowsAt(reader, data.right.link),
        await sameFieldsAt(reader, data.same),
      ),
      leftJoinedRowSchema,
    );
  }

  readonly of = "rowsLeftJoinedWhere";

  constructor(left: Rows<F>, right: Rows<G>, same: readonly SameFields[]) {
    super(RowsLeftJoinedWhere.schema, left, right, same);
  }
}

export { RowsJoinedAt, RowsJoinedAtClosureOf, RowsJoinedAtLinksOf, RowsJoinedWhere, RowsLeftJoinedWhere };

const sameFieldsAt = (reader: Reader, same: readonly LinkValue<unknown>[]): Promise<SameFields[]> =>
  Promise.all(same.map((sameFields) => objectAt(reader, sameFields.link, sameFieldsSchema)));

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
