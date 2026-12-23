import {
  type Blob,
  checkObject,
  type DataObject,
  encodeObject,
  objectFitting,
  type Reader,
  Reference,
  type SchemaObject,
  TaggedObject,
} from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { type Blobs, membersTold, Objects, Rows } from "./collection.ts";
import { schemaAt } from "./collection-at.ts";
import { linkTo } from "./links.ts";
import { MembersOf } from "./members-of.ts";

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
   * - why: given the member and the scope it is read with, and nothing else. An object reads its closure alone,
   *   so what is given of a member is settled by the link of the member.
   * - must: the scope holds the member, so that an object reads its closure with it.
   */
  abstract membersGivenOf(member: Blob, scope: Reader): Promise<readonly TaggedObject[]>;

  abstract membersOf(collection: Blobs): Blobs;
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

  membersOf(collection: Blobs): Objects {
    return new Objects(new MembersOf(collection, this));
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

  membersOf(collection: Blobs): Rows<T> {
    return new Rows(new MembersOf(collection, this), this.rowSchema);
  }
}

export const heldObjectSchema = schema("Held Object", { schema: link(), object: link() });

class HeldObjectOfObject extends DeclaredFunction<typeof HeldObjectOfObject.schema> {
  static readonly schema = schema("Held Object Of Object", {});

  static async read(): Promise<HeldObjectOfObject> {
    return new HeldObjectOfObject();
  }

  readonly of = "heldObjectOfObject";
  readonly object = encodeObject(HeldObjectOfObject.schema, {});

  async membersGivenOf(member: Blob, scope: Reader): Promise<readonly TaggedObject[]> {
    const object = checkObject(member);
    if (!(object instanceof TaggedObject)) return [];
    const schemaBlob = await object.readLinkedBlob(object.type, scope);
    return [
      encodeObject(heldObjectSchema, { schema: Reference.fromBlob(schemaBlob), object: Reference.fromBlob(object) }),
    ];
  }

  membersOf(collection: Blobs): Rows<typeof heldObjectSchema> {
    if (!(collection instanceof Objects))
      throw new Error(
        `rows of ${heldObjectSchema.title} are given of objects, and these are ${membersTold(collection)}`,
      );
    return new Rows(new MembersOf(collection, this), heldObjectSchema);
  }
}

export type MemberFunction = ObjectOfBlob | RowOfSchema | HeldObjectOfObject;

export { HeldObjectOfObject, ObjectOfBlob, RowOfSchema };

export const objectOfBlob: ObjectOfBlob = new ObjectOfBlob();

export const rowOfSchema = <T extends SchemaObject>(rowSchema: T): RowOfSchema<T> => new RowOfSchema(rowSchema);

export const heldObjectOfObject: HeldObjectOfObject = new HeldObjectOfObject();
