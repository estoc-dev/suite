import {
  type Blob,
  type DataObject,
  encodeObject,
  type FieldValues,
  type FieldValuesOf,
  type Reference,
  type SchemaObject,
  setOf,
  type TaggedObject,
} from "@estoc/object";
import { link, schema, set, string } from "@estoc/schema";
import { linkTo } from "./links.ts";
import { requireFieldHoldingLinks } from "./row-fields.ts";

// why: under a symbol that the package does not export, as the field under it tells the types what a member is,
// and holds nothing to read.
export declare const memberOfType: unique symbol;

export const linkedTypeSchema = schema("Linked Type", { field: string(), type: link() });

export const memberTypeSchemas = {
  blob: schema("Blob Type", {}),
  object: schema("Object Type", {}),
  row: schema("Row Type", { rowSchema: link(), links: set(link()) }),
};

/**
 * - why: tells how a member and what it links to are read, link after link, and not which members there are or
 *   whether each reads its closure, which those that give the members answer for.
 * - why: an object, as what declares an input writes the type it takes and reads it back.
 * - must: make one of members that are all of it, as a queryable reads a member as its type tells and checks no
 *   member against it.
 */
export abstract class MemberType<out M extends Blob = Blob> {
  declare readonly [memberOfType]: M;
  abstract readonly object: DataObject;

  /** why: none where nothing is told of the field, and what a member links to there is then read as a blob. */
  typeLinkedAt(_field: string): MemberType | undefined {
    return undefined;
  }

  abstract fits(wanted: MemberType): boolean;
}

class BlobType extends MemberType<Blob> {
  readonly object = encodeObject(memberTypeSchemas.blob, {});

  fits(wanted: MemberType): boolean {
    return wanted instanceof BlobType;
  }
}

export class ObjectType extends MemberType<TaggedObject> {
  readonly object = encodeObject(memberTypeSchemas.object, {});

  fits(wanted: MemberType): boolean {
    return !(wanted instanceof RowType);
  }
}

export const blobType: MemberType<Blob> = new BlobType();

export const objectType: MemberType<TaggedObject> = new ObjectType();

/**
 * why: a link told to lead to blobs is held apart from one that nothing is told of, though both are read alike,
 * as `collectionLinkedAt` gives the collection of a link that is told of and refuses one that is not.
 */
export class RowType<S extends SchemaObject = SchemaObject> extends MemberType<DataObject<S>> {
  readonly rowSchema: S;
  readonly linkedTypes: ReadonlyMap<string, MemberType>;
  readonly object: DataObject<typeof memberTypeSchemas.row>;

  constructor(rowSchema: S, linkedTypes: Iterable<readonly [field: string, type: MemberType]>) {
    super();
    this.rowSchema = rowSchema;
    this.linkedTypes = new Map(linkedTypes);
    for (const field of this.linkedTypes.keys()) requireFieldHoldingLinks(rowSchema, field);
    this.object = encodeObject(memberTypeSchemas.row, {
      rowSchema: linkTo(rowSchema),
      links: setOf(
        Array.from(this.linkedTypes, ([field, type]) =>
          linkTo(encodeObject(linkedTypeSchema, { field, type: linkTo(type.object) })),
        ),
      ),
    });
  }

  override typeLinkedAt(field: string): MemberType | undefined {
    return this.linkedTypes.get(field);
  }

  fits(wanted: MemberType): boolean {
    if (!(wanted instanceof RowType)) return true;
    if (wanted.rowSchema.link !== this.rowSchema.link) return false;
    return [...wanted.linkedTypes].every(([field, type]) => (this.typeLinkedAt(field) ?? blobType).fits(type));
  }
}

function typeCommonToBoth(one: MemberType, other: MemberType): MemberType {
  if (one instanceof BlobType || other instanceof BlobType) return blobType;
  if (!(one instanceof RowType && other instanceof RowType) || one.rowSchema.link !== other.rowSchema.link)
    return objectType;
  return new RowType(
    one.rowSchema,
    [...one.linkedTypes].flatMap(([field, type]) => {
      const otherType = other.typeLinkedAt(field);
      return otherType === undefined ? [] : [[field, typeCommonToBoth(type, otherType)] as const];
    }),
  );
}

/** why: the type that tells the most of those that each type given fits, so members of any of them are read by it. */
export const typeCommonTo = ([first, ...others]: readonly [MemberType, ...MemberType[]]): MemberType =>
  others.reduce(typeCommonToBoth, first);

type LinksHeld = Reference<unknown> | readonly Reference<unknown>[];

type FieldHoldingLinks<F extends FieldValues> = {
  [N in keyof F & string]: NonNullable<F[N]> extends LinksHeld ? N : never;
}[keyof F & string];

type MemberLinkedThrough<T> =
  NonNullable<T> extends Reference<infer M> | readonly Reference<infer M>[] ? (M extends Blob ? M : Blob) : never;

/**
 * why: each link is told what it leads to in a call of its own and not under a key of one object, since the types
 * check a name that is given alone against the fields of the schema, and let an object have keys that the schema
 * has not.
 */
export class LinkedTypes<S extends SchemaObject> {
  at<N extends FieldHoldingLinks<FieldValuesOf<S>>>(
    field: N,
    type: MemberType<MemberLinkedThrough<FieldValuesOf<S>[N]>>,
  ): readonly [N, MemberType] {
    return [field, type];
  }
}

/**
 * must: tell of each link that the schema types as leading to rows what those rows are, as the types take the
 * schema at its word, and a link left out here is read as one to a blob.
 */
export const rowType = <S extends SchemaObject>(
  rowSchema: S,
  linkedTypesOf: (links: LinkedTypes<S>) => readonly (readonly [string, MemberType])[] = () => [],
): RowType<S> => new RowType(rowSchema, linkedTypesOf(new LinkedTypes()));
