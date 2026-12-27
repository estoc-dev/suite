import {
  type Blob,
  checkObject,
  DataObject,
  encodeObject,
  type FieldValues,
  type FieldValuesOf,
  isValueList,
  MalformedObject,
  memberOf,
  Reference,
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
 */
export abstract class MemberType<out M extends Blob = Blob> {
  declare readonly [memberOfType]: M;
  abstract readonly object: DataObject;

  /** why: a blob where nothing more is told of the field, as a stranger writes an object that links anywhere under any field. */
  typeLinkedAt(_field: string): MemberType {
    return blobType;
  }

  abstract fits(wanted: MemberType): boolean;

  abstract parseMember(blob: Blob): M;

  async readMember(blob: Blob): Promise<M> {
    return this.parseMember(blob);
  }
}

function parseObject(blob: Blob): TaggedObject {
  const object = checkObject(blob);
  if (object instanceof MalformedObject) throw new Error(`${blob.link} is not an object: ${object.reason}`);
  return object;
}

class BlobType extends MemberType<Blob> {
  readonly object = encodeObject(memberTypeSchemas.blob, {});

  fits(wanted: MemberType): boolean {
    return wanted instanceof BlobType;
  }

  parseMember(blob: Blob): Blob {
    return blob;
  }
}

export class ObjectType extends MemberType<TaggedObject> {
  readonly object = encodeObject(memberTypeSchemas.object, {});

  fits(wanted: MemberType): boolean {
    return !(wanted instanceof RowType);
  }

  parseMember(blob: Blob): TaggedObject {
    return parseObject(blob);
  }
}

export const blobType: MemberType<Blob> = new BlobType();

export const objectType: MemberType<TaggedObject> = new ObjectType();

function typesLinkedBy(
  rowSchema: SchemaObject,
  linkedTypes: Iterable<readonly [field: string, type: MemberType]>,
): Map<string, MemberType> {
  const typesLinked = new Map<string, MemberType>();
  for (const [field, type] of linkedTypes) {
    requireFieldHoldingLinks(rowSchema, field);
    const typeTold = typesLinked.get(field);
    if (typeTold !== undefined && typeTold.object.link !== type.object.link)
      throw new Error(`a row of ${rowSchema.title} is told to link to members of two types under ${field}`);
    typesLinked.set(field, type);
  }
  return typesLinked;
}

function referencesAt(row: DataObject, field: string): Reference<unknown>[] {
  const value = memberOf(row.data, field);
  if (value === undefined) return [];
  return (isValueList(value) ? value : [value]).filter((item) => item instanceof Reference);
}

/**
 * why: a link told to lead to blobs is left out, as one that nothing is told of leads to blobs as well, so a type
 * is written as one object however it is told.
 */
export class RowType<S extends SchemaObject = SchemaObject> extends MemberType<DataObject<S>> {
  readonly rowSchema: S;
  readonly linkedTypes: ReadonlyMap<string, MemberType>;
  readonly object: DataObject<typeof memberTypeSchemas.row>;

  constructor(rowSchema: S, linkedTypes: Iterable<readonly [field: string, type: MemberType]>) {
    super();
    this.rowSchema = rowSchema;
    this.linkedTypes = new Map(
      [...typesLinkedBy(rowSchema, linkedTypes)].filter(([, type]) => !(type instanceof BlobType)),
    );
    this.object = encodeObject(memberTypeSchemas.row, {
      rowSchema: linkTo(rowSchema),
      links: setOf(
        Array.from(this.linkedTypes, ([field, type]) =>
          linkTo(encodeObject(linkedTypeSchema, { field, type: linkTo(type.object) })),
        ),
      ),
    });
  }

  override typeLinkedAt(field: string): MemberType {
    return this.linkedTypes.get(field) ?? blobType;
  }

  fits(wanted: MemberType): boolean {
    if (!(wanted instanceof RowType)) return true;
    if (wanted.rowSchema.link !== this.rowSchema.link) return false;
    return [...wanted.linkedTypes].every(([field, type]) => this.typeLinkedAt(field).fits(type));
  }

  parseMember(blob: Blob): DataObject<S> {
    return new DataObject(parseObject(blob), this.rowSchema);
  }

  override async readMember(blob: Blob): Promise<DataObject<S>> {
    const row = this.parseMember(blob);
    for (const [field, type] of this.linkedTypes)
      for (const reference of referencesAt(row, field)) await type.readMember(await reference.read());
    return row;
  }
}

function typeCommonToBoth(one: MemberType, other: MemberType): MemberType {
  if (one instanceof BlobType || other instanceof BlobType) return blobType;
  if (!(one instanceof RowType && other instanceof RowType) || one.rowSchema.link !== other.rowSchema.link)
    return objectType;
  return new RowType(
    one.rowSchema,
    Array.from(one.linkedTypes, ([field, type]) => [field, typeCommonToBoth(type, other.typeLinkedAt(field))] as const),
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

export const rowType = <S extends SchemaObject>(
  rowSchema: S,
  linkedTypesOf: (links: LinkedTypes<S>) => readonly (readonly [string, MemberType])[] = () => [],
): RowType<S> => new RowType(rowSchema, linkedTypesOf(new LinkedTypes()));

export function membersOfTypeTold(memberType: MemberType): string {
  if (memberType instanceof RowType) return `rows of ${memberType.rowSchema.title}`;
  return memberType instanceof ObjectType ? "objects" : "blobs";
}
