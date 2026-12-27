import {
  type Blob,
  checkObject,
  type DataObject,
  encodeObject,
  objectFitting,
  Reference,
  type SchemaObject,
  TaggedObject,
} from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { heldBlobOf, heldBlobSchema } from "./blob-rows.ts";
import { linkTo } from "./links.ts";
import { type MemberType, objectType, RowType, rowType } from "./member-type.ts";
import { MembersOf } from "./members-of.ts";
import { membersTold, ObjectQuery, type Query, RowQuery } from "./queries.ts";
import { schemaAt } from "./query-at.ts";

/**
 * - why: an object of its own that links to nothing of the collection it is run on, so one function is told
 *   once and run on any collection whose members it takes.
 * - must: `membersOf` refuses a collection of members that the function does not take, as what is read of a store
 *   is of no type that tells.
 * - must: a function writes its object of all that settles what `membersGivenOf` gives, as a queryable keeps what
 *   it gives of a member by the link of that object.
 */
abstract class DeclaredFunction<O extends SchemaObject = SchemaObject> {
  abstract readonly of: string;
  abstract readonly object: DataObject<O>;

  /**
   * must: what is given of `member` is settled by its closure alone. A queryable keeps what is given by the link of
   * the member, and reads it at any revision that holds the member.
   */
  abstract membersGivenOf(member: Blob): Promise<readonly TaggedObject[]>;

  abstract typeGivenOf(memberType: MemberType): MemberType;

  abstract membersOf(collection: Query): Query;
}

class ObjectOfBlob extends DeclaredFunction<typeof ObjectOfBlob.schema> {
  static readonly schema = schema("Object Of Blob", {});

  static async read(): Promise<ObjectOfBlob> {
    return new ObjectOfBlob();
  }

  readonly of = "objectOfBlob";
  readonly object = encodeObject(ObjectOfBlob.schema, {});

  async membersGivenOf(member: Blob): Promise<readonly TaggedObject[]> {
    const object = checkObject(member);
    return object instanceof TaggedObject ? [object] : [];
  }

  typeGivenOf(_memberType: MemberType): MemberType {
    return objectType;
  }

  membersOf(collection: Query): ObjectQuery {
    return new ObjectQuery(new MembersOf(collection, this));
  }
}

class RowOfSchema<T extends SchemaObject = SchemaObject> extends DeclaredFunction<typeof RowOfSchema.schema> {
  static readonly schema = schema("Row Of Schema", { rowSchema: link() });

  static async read(object: RowOfSchema["object"]): Promise<RowOfSchema> {
    const { data } = object;
    return new RowOfSchema(await schemaAt(data.rowSchema));
  }

  readonly of = "rowOfSchema";
  readonly rowSchema: T;
  readonly object: DataObject<typeof RowOfSchema.schema>;

  constructor(rowSchema: T) {
    super();
    this.rowSchema = rowSchema;
    this.object = encodeObject(RowOfSchema.schema, { rowSchema: linkTo(rowSchema) });
  }

  async membersGivenOf(member: Blob): Promise<readonly TaggedObject[]> {
    const row = objectFitting(member, this.rowSchema);
    return row === undefined ? [] : [row];
  }

  typeGivenOf(_memberType: MemberType): MemberType {
    return rowType(this.rowSchema);
  }

  membersOf(collection: Query): RowQuery<T> {
    return new RowQuery(new MembersOf(collection, this), this.rowSchema);
  }
}

export const heldObjectSchema = schema("Held Object", { schema: link(), object: link<TaggedObject>() });

class HeldObjectOfObject extends DeclaredFunction<typeof HeldObjectOfObject.schema> {
  static readonly schema = schema("Held Object Of Object", {});

  static async read(): Promise<HeldObjectOfObject> {
    return new HeldObjectOfObject();
  }

  readonly of = "heldObjectOfObject";
  readonly object = encodeObject(HeldObjectOfObject.schema, {});

  async membersGivenOf(member: Blob): Promise<readonly TaggedObject[]> {
    const object = checkObject(member);
    if (!(object instanceof TaggedObject)) return [];
    const schemaBlob = await object.readLinkedBlob(object.type);
    return [
      encodeObject(heldObjectSchema, { schema: Reference.fromBlob(schemaBlob), object: Reference.fromBlob(object) }),
    ];
  }

  typeGivenOf(memberType: MemberType): MemberType {
    return new RowType(heldObjectSchema, [["object", memberType]]);
  }

  membersOf(collection: Query): RowQuery<typeof heldObjectSchema> {
    if (!(collection instanceof ObjectQuery))
      throw new Error(
        `rows of ${heldObjectSchema.title} are given of objects, and these are ${membersTold(collection)}`,
      );
    return new RowQuery(new MembersOf(collection, this), heldObjectSchema);
  }
}

class HeldBlobOfBlob extends DeclaredFunction<typeof HeldBlobOfBlob.schema> {
  static readonly schema = schema("Held Blob Of Blob", {});

  static async read(): Promise<HeldBlobOfBlob> {
    return new HeldBlobOfBlob();
  }

  readonly of = "heldBlobOfBlob";
  readonly object = encodeObject(HeldBlobOfBlob.schema, {});

  async membersGivenOf(member: Blob): Promise<readonly TaggedObject[]> {
    return [await heldBlobOf(member)];
  }

  typeGivenOf(memberType: MemberType): MemberType {
    return new RowType(heldBlobSchema, [["blob", memberType]]);
  }

  membersOf(collection: Query): RowQuery<typeof heldBlobSchema> {
    return new RowQuery(new MembersOf(collection, this), heldBlobSchema);
  }
}

export type MemberFunction = ObjectOfBlob | RowOfSchema | HeldObjectOfObject | HeldBlobOfBlob;

export { HeldBlobOfBlob, HeldObjectOfObject, ObjectOfBlob, RowOfSchema };

export const objectOfBlob: ObjectOfBlob = new ObjectOfBlob();

export const rowOfSchema = <T extends SchemaObject>(rowSchema: T): RowOfSchema<T> => new RowOfSchema(rowSchema);

export const heldObjectOfObject: HeldObjectOfObject = new HeldObjectOfObject();

export const heldBlobOfBlob: HeldBlobOfBlob = new HeldBlobOfBlob();
