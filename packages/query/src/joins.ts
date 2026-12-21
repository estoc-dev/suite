import {
  type DataObject,
  encodeObject,
  type LinkItem,
  type Reference,
  type SchemaObject,
  type SetValue,
  type TaggedObject,
  typeNameOf,
} from "@estoc/object";
import { link, type OptionalField, optional, type SetField, type StringItem, schema, set, string } from "@estoc/schema";
import { type Blobs, type MemberOf, Rows } from "./collection.ts";
import { collectionAt, objectAt, rowsAt, valuesAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import {
  collectionsGivingClosuresOf,
  collectionsGivingMembersOf,
  collectionsGivingRowsLinkedBy,
  collectionsOnce,
} from "./collections-giving-rows.ts";
import { linkSetOf, linkTo } from "./links.ts";
import { fieldOf, requireLinkAt } from "./row-fields.ts";
import { comparedTypes } from "./value-objects.ts";

export type JoinedRowSchema<L extends SchemaObject = SchemaObject, T = unknown> = SchemaObject<{
  readonly title: "Joined Row";
  readonly fields: { readonly left: LinkItem<DataObject<L>>; readonly right: LinkItem<T> };
}>;

/**
 * why: a function and not one value, as the bytes of the schema say that each field holds a link and not what the
 * link leads to, so each query gives the types that it can tell.
 */
export const joinedRowSchema = <L extends SchemaObject = SchemaObject, T = unknown>(): JoinedRowSchema<L, T> =>
  schema("Joined Row", { left: link<DataObject<L>>(), right: link<T>() });

abstract class RowsJoined<
  O extends SchemaObject<{
    readonly title: string;
    readonly fields: { readonly left: LinkItem; readonly right: LinkItem };
  }>,
  S extends SchemaObject,
  R extends Blobs,
> extends CollectionDerivation<O> {
  readonly left: Rows<S>;
  readonly right: R;

  constructor(left: Rows<S>, right: R) {
    super([left, right]);
    this.left = left;
    this.right = right;
  }

  collectionLinkedAt(field: string): Rows<S> | R | undefined {
    if (field === "left") return this.left;
    return field === "right" ? this.right : undefined;
  }

  collectionsGivingRowsLinkedAt(field: string): readonly Rows<SchemaObject>[] {
    if (field === "left") return [this.left];
    return field === "right" ? collectionsGivingMembersOf(this.right) : [];
  }
}

class RowsJoinedAt<S extends SchemaObject = SchemaObject> extends RowsJoined<typeof RowsJoinedAt.schema, S, Blobs> {
  static readonly schema = schema("Rows Joined At", { left: link(), field: string(), right: link() });

  static async read(object: RowsJoinedAt["object"]) {
    const { data } = object;
    return rowsJoinedAt(await rowsAt(object, data.left.link), data.field, await collectionAt(object, data.right.link));
  }

  readonly of = "rowsJoinedAt";
  readonly field: string;
  readonly object: DataObject<typeof RowsJoinedAt.schema>;

  constructor(left: Rows<S>, field: string, right: Blobs) {
    requireLinkAt(left.rowSchema, field);
    super(left, right);
    this.field = field;
    this.object = encodeObject(RowsJoinedAt.schema, {
      left: linkTo(left.query.object),
      field,
      right: linkTo(right.query.object),
    });
  }
}

type RowsReachedSchema = SchemaObject<{
  readonly title: string;
  readonly fields: { readonly left: LinkItem; readonly field: StringItem };
}>;

/**
 * why: no rows stand on the right, as what a row on the left links to tells every link its joined rows
 * reach, and joined rows are kept to the rows of others by joining them at `right`.
 */
abstract class RowsReached<O extends RowsReachedSchema, S extends SchemaObject> extends CollectionDerivation<O> {
  readonly left: Rows<S>;
  readonly field: string;

  constructor(left: Rows<S>, field: string) {
    requireLinkAt(left.rowSchema, field);
    super([left]);
    this.left = left;
    this.field = field;
  }

  collectionLinkedAt(field: string): Rows<S> | undefined {
    return field === "left" ? this.left : undefined;
  }

  collectionsGivingRowsLinkedAt(field: string): readonly Rows<SchemaObject>[] {
    if (field === "left") return [this.left];
    return field === "right" ? this.collectionsGivingRowsReached : [];
  }

  protected abstract get collectionsGivingRowsReached(): readonly Rows<SchemaObject>[];
}

class RowsJoinedAtLinksOf<S extends SchemaObject = SchemaObject> extends RowsReached<
  typeof RowsJoinedAtLinksOf.schema,
  S
> {
  static readonly schema = schema("Rows Joined At Links Of", { left: link(), field: string() });

  static async read(object: RowsJoinedAtLinksOf["object"]) {
    const { data } = object;
    return rowsJoinedAtLinksOf(await rowsAt(object, data.left.link), data.field);
  }

  readonly of = "rowsJoinedAtLinksOf";
  readonly object: DataObject<typeof RowsJoinedAtLinksOf.schema>;

  constructor(left: Rows<S>, field: string) {
    super(left, field);
    this.object = encodeObject(RowsJoinedAtLinksOf.schema, { left: linkTo(left.query.object), field });
  }

  protected get collectionsGivingRowsReached(): readonly Rows<SchemaObject>[] {
    return collectionsOnce(
      this.left.query.collectionsGivingRowsLinkedAt(this.field).flatMap(collectionsGivingRowsLinkedBy),
    );
  }
}

class RowsJoinedAtClosureOf<S extends SchemaObject = SchemaObject> extends RowsReached<
  typeof RowsJoinedAtClosureOf.schema,
  S
> {
  static readonly schema = schema("Rows Joined At Closure Of", { left: link(), field: string() });

  static async read(object: RowsJoinedAtClosureOf["object"]) {
    const { data } = object;
    return rowsJoinedAtClosureOf(await rowsAt(object, data.left.link), data.field);
  }

  readonly of = "rowsJoinedAtClosureOf";
  readonly object: DataObject<typeof RowsJoinedAtClosureOf.schema>;

  constructor(left: Rows<S>, field: string) {
    super(left, field);
    this.object = encodeObject(RowsJoinedAtClosureOf.schema, { left: linkTo(left.query.object), field });
  }

  protected get collectionsGivingRowsReached(): readonly Rows<SchemaObject>[] {
    return collectionsGivingClosuresOf(this.left.query.collectionsGivingRowsLinkedAt(this.field));
  }
}

export type LeftJoinedRowSchema<L extends SchemaObject = SchemaObject, T = DataObject> = SchemaObject<{
  readonly title: "Left Joined Row";
  readonly fields: { readonly left: LinkItem<DataObject<L>>; readonly right: OptionalField<LinkItem<T>> };
}>;

/**
 * why: a schema of its own, since each row on the left gives a joined row whether or not a row on the right
 * holds the same, and so `right` is left out where none does.
 */
export const leftJoinedRowSchema = <L extends SchemaObject = SchemaObject, T = DataObject>(): LeftJoinedRowSchema<
  L,
  T
> => schema("Left Joined Row", { left: link<DataObject<L>>(), right: optional(link<T>()) });

const sameFieldsSchema = schema("Same Fields", { field: string(), rightField: string() });

export type SameFields = DataObject<typeof sameFieldsSchema>;

export const fieldsHoldingSame = (field: string, rightField: string): SameFields =>
  encodeObject(sameFieldsSchema, { field, rightField });

function requireFieldsJoined(left: SchemaObject, right: SchemaObject, { field, rightField }: SameFields["data"]): void {
  const [type, rightType] = [typeNameOf(fieldOf(left, field)), typeNameOf(fieldOf(right, rightField))];
  if (type !== rightType || !comparedTypes.includes(type))
    throw new Error(
      `a row of ${left.title} holds ${type} under ${field} and one of ${right.title} holds ${rightType} under ${rightField}, and rows are joined where both hold a link, a string, an integer or a boolean`,
    );
}

type RowsJoinedBySameSchema = SchemaObject<{
  readonly title: string;
  readonly fields: { readonly left: LinkItem; readonly right: LinkItem; readonly same: SetField<LinkItem> };
}>;

abstract class RowsJoinedBySame<
  O extends RowsJoinedBySameSchema,
  S extends SchemaObject,
  T extends SchemaObject,
> extends RowsJoined<O, S, Rows<T>> {
  readonly same: readonly SameFields[];
  readonly #linksToSame: SetValue<Reference<unknown>>;

  constructor(left: Rows<S>, right: Rows<T>, same: readonly SameFields[]) {
    const { links, items: sameOnce } = linkSetOf(same, (sameFields) => sameFields);
    if (sameOnce.length === 0)
      throw new Error("rows are joined where fields hold the same, and no two fields are told here");
    for (const { data } of sameOnce) requireFieldsJoined(left.rowSchema, right.rowSchema, data);
    super(left, right);
    this.same = sameOnce;
    this.#linksToSame = links;
  }

  /**
   * why: each kind writes its object of this, and this class writes none with a schema given, as the compiler does
   * not tell what the data of a schema it is not given holds.
   */
  protected get objectData() {
    return {
      left: linkTo(this.left.query.object),
      right: linkTo(this.right.query.object),
      same: this.#linksToSame,
    };
  }
}

class RowsJoinedWhere<
  S extends SchemaObject = SchemaObject,
  T extends SchemaObject = SchemaObject,
> extends RowsJoinedBySame<typeof RowsJoinedWhere.schema, S, T> {
  static readonly schema = schema("Rows Joined Where", { left: link(), right: link(), same: set(link()) });

  static async read(object: RowsJoinedWhere["object"]) {
    const { data } = object;
    return rowsJoinedWhere(
      await rowsAt(object, data.left.link),
      await rowsAt(object, data.right.link),
      await sameFieldsAt(object, data.same),
    );
  }

  readonly of = "rowsJoinedWhere";
  readonly object: DataObject<typeof RowsJoinedWhere.schema>;

  constructor(left: Rows<S>, right: Rows<T>, same: readonly SameFields[]) {
    super(left, right, same);
    this.object = encodeObject(RowsJoinedWhere.schema, this.objectData);
  }
}

class RowsLeftJoinedWhere<
  S extends SchemaObject = SchemaObject,
  T extends SchemaObject = SchemaObject,
> extends RowsJoinedBySame<typeof RowsLeftJoinedWhere.schema, S, T> {
  static readonly schema = schema("Rows Left Joined Where", { left: link(), right: link(), same: set(link()) });

  static async read(object: RowsLeftJoinedWhere["object"]) {
    const { data } = object;
    return rowsLeftJoinedWhere(
      await rowsAt(object, data.left.link),
      await rowsAt(object, data.right.link),
      await sameFieldsAt(object, data.same),
    );
  }

  readonly of = "rowsLeftJoinedWhere";
  readonly object: DataObject<typeof RowsLeftJoinedWhere.schema>;

  constructor(left: Rows<S>, right: Rows<T>, same: readonly SameFields[]) {
    super(left, right, same);
    this.object = encodeObject(RowsLeftJoinedWhere.schema, this.objectData);
  }
}

export { RowsJoinedAt, RowsJoinedAtClosureOf, RowsJoinedAtLinksOf, RowsJoinedWhere, RowsLeftJoinedWhere };

const sameFieldsAt = (object: TaggedObject, same: readonly Reference<unknown>[]): Promise<SameFields[]> =>
  valuesAt(same, (link) => objectAt(object, link, sameFieldsSchema));

export const rowsJoinedAt = <S extends SchemaObject, R extends Blobs>(
  left: Rows<S>,
  field: string,
  right: R,
): Rows<JoinedRowSchema<S, MemberOf<R>>> =>
  new Rows(new RowsJoinedAt(left, field, right), joinedRowSchema<S, MemberOf<R>>());

export const rowsJoinedAtLinksOf = <S extends SchemaObject>(
  left: Rows<S>,
  field: string,
): Rows<JoinedRowSchema<S, unknown>> => new Rows(new RowsJoinedAtLinksOf(left, field), joinedRowSchema<S, unknown>());

export const rowsJoinedAtClosureOf = <S extends SchemaObject>(
  left: Rows<S>,
  field: string,
): Rows<JoinedRowSchema<S, unknown>> => new Rows(new RowsJoinedAtClosureOf(left, field), joinedRowSchema<S, unknown>());

export const rowsJoinedWhere = <S extends SchemaObject, T extends SchemaObject>(
  left: Rows<S>,
  right: Rows<T>,
  same: readonly SameFields[],
): Rows<JoinedRowSchema<S, DataObject<T>>> =>
  new Rows(new RowsJoinedWhere(left, right, same), joinedRowSchema<S, DataObject<T>>());

export const rowsLeftJoinedWhere = <S extends SchemaObject, T extends SchemaObject>(
  left: Rows<S>,
  right: Rows<T>,
  same: readonly SameFields[],
): Rows<LeftJoinedRowSchema<S, DataObject<T>>> =>
  new Rows(new RowsLeftJoinedWhere(left, right, same), leftJoinedRowSchema<S, DataObject<T>>());
