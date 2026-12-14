import {
  type Bytes,
  encodeObject,
  LinkValue,
  objectFitting,
  type Reader,
  type SchemaObject,
  type TypedObject,
  type UntypedObject,
  untypedObjectOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import { type Blobs, membersTold, Objects, Rows } from "./collection.ts";
import { schemaAt } from "./collection-at.ts";
import { blobsOfDeclaration, type LinkedValue, linkTo } from "./linked-values.ts";
import { MembersOf } from "./members-of.ts";

/**
 * - why: an object of its own that links to nothing of the collection it is run on, so one function is told
 *   once and run on any collection whose members it takes.
 * - why: a protected member, and the class of each function exported as a type alone from the package, so the
 *   compiler takes no object written out for a function.
 * - must: a function gives among `linkedValues` each value that the data of its object links to.
 * - must: `membersOf` refuses a collection of members that the function does not take, as what is read of a store
 *   is of no type that tells.
 */
abstract class DeclaredFunction<D extends ValueMap = ValueMap> {
  abstract readonly of: string;
  abstract readonly object: TypedObject<D>;
  protected abstract get linkedValues(): readonly LinkedValue[];

  get blobs(): Bytes<unknown>[] {
    return blobsOfDeclaration(this.object, this.linkedValues);
  }

  /** why: given the bytes of the member and no reader, so what it gives is settled by the link of the member. */
  abstract membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[];

  abstract membersOf(collection: Blobs): Blobs;
}

class ObjectOfBlob extends DeclaredFunction<DataOf<typeof ObjectOfBlob.schema>> {
  static readonly schema = schema("Object Of Blob", {});

  static async read(): Promise<ObjectOfBlob> {
    return new ObjectOfBlob();
  }

  readonly of = "objectOfBlob";
  protected readonly linkedValues = [];
  readonly object = encodeObject(ObjectOfBlob.schema, {});

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const object = untypedObjectOf(member);
    return object === undefined ? [] : [object];
  }

  membersOf(collection: Blobs): Objects {
    return new Objects(new MembersOf(collection, this));
  }
}

class RowOfSchema<G extends ValueMap = ValueMap> extends DeclaredFunction<DataOf<typeof RowOfSchema.schema>> {
  static readonly schema = schema("Row Of Schema", { rowSchema: link() });

  static async read({ data }: RowOfSchema["object"], reader: Reader): Promise<RowOfSchema> {
    return new RowOfSchema(await schemaAt(reader, data.rowSchema.link));
  }

  readonly of = "rowOfSchema";
  readonly rowSchema: SchemaObject<G>;
  readonly object: TypedObject<DataOf<typeof RowOfSchema.schema>>;

  constructor(rowSchema: SchemaObject<G>) {
    super();
    this.rowSchema = rowSchema;
    this.object = encodeObject(RowOfSchema.schema, { rowSchema: linkTo(rowSchema) });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.rowSchema];
  }

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const row = objectFitting(member, this.rowSchema);
    return row === undefined ? [] : [row];
  }

  membersOf(collection: Blobs): Rows<G> {
    return new Rows(new MembersOf(collection, this), this.rowSchema);
  }
}

export const heldObjectSchema = schema("Held Object", { schema: link(), object: link() });

export type HeldObjectData = DataOf<typeof heldObjectSchema>;

class HeldObjectOfObject extends DeclaredFunction<DataOf<typeof HeldObjectOfObject.schema>> {
  static readonly schema = schema("Held Object Of Object", {});

  static async read(): Promise<HeldObjectOfObject> {
    return new HeldObjectOfObject();
  }

  readonly of = "heldObjectOfObject";
  protected readonly linkedValues = [];
  readonly object = encodeObject(HeldObjectOfObject.schema, {});

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const object = untypedObjectOf(member);
    if (object === undefined) return [];
    return [
      encodeObject(heldObjectSchema, { schema: new LinkValue(object.descriptor), object: new LinkValue(object.link) }),
    ];
  }

  membersOf(collection: Blobs): Rows<HeldObjectData> {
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

export const rowOfSchema = <G extends ValueMap>(rowSchema: SchemaObject<G>): RowOfSchema<G> =>
  new RowOfSchema(rowSchema);

export const heldObjectOfObject: HeldObjectOfObject = new HeldObjectOfObject();
