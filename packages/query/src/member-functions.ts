import {
  type Bytes,
  blobsOf,
  encodeObject,
  LinkValue,
  objectFitting,
  type SchemaObject,
  type TypedObject,
  type UntypedObject,
  untypedObjectOf,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import { kindOf, LinkedObjects, linkTo } from "./linked-objects.ts";
import { blobMembers, type Members, objectMembers, rowMembersOf } from "./members.ts";

/**
 * - why: an object of its own that links to nothing of the collection it is run on, so one function is told
 *   once and run on any collection whose members it takes.
 * - why: a private field, and the class of each function exported as a type alone, so the compiler takes no
 *   object written out for a function.
 */
abstract class DeclaredFunction<D extends ValueMap = ValueMap> {
  abstract readonly of: string;
  abstract readonly membersTaken: Members;
  abstract readonly membersGiven: Members;
  readonly object: TypedObject<D>;
  readonly #linked: LinkedObjects;

  constructor(object: TypedObject<D>, linked: LinkedObjects) {
    this.object = object;
    this.#linked = linked;
  }

  get blobs(): Bytes<unknown>[] {
    return [...blobsOf(this.object), ...this.#linked.blobsLinkedBy(this.object)];
  }

  /** why: given the bytes of the member and no reader, so what it gives is settled by the link of the member. */
  abstract membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[];
}

const objectOfBlobKind = schema("Object Of Blob", {});

class ObjectOfBlob extends DeclaredFunction<DataOf<typeof objectOfBlobKind>> {
  readonly of = "objectOfBlob";
  readonly membersTaken = blobMembers;
  readonly membersGiven = objectMembers;

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const object = untypedObjectOf(member);
    return object === undefined ? [] : [object];
  }
}

const rowOfSchemaKind = schema("Row Of Schema", { rowSchema: link() });

class RowOfSchema extends DeclaredFunction<DataOf<typeof rowOfSchemaKind>> {
  readonly of = "rowOfSchema";
  readonly membersTaken = blobMembers;
  readonly rowSchema: SchemaObject;
  readonly membersGiven: Members;

  constructor(object: TypedObject<DataOf<typeof rowOfSchemaKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.rowSchema = linked.schemaAt(object.data.rowSchema);
    this.membersGiven = rowMembersOf(this.rowSchema);
  }

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const row = objectFitting(member, this.rowSchema);
    return row === undefined ? [] : [row];
  }
}

export const heldObjectSchema = schema("Held Object", { schema: link(), object: link() });

export type HeldObjectData = DataOf<typeof heldObjectSchema>;

const heldObjectOfObjectKind = schema("Held Object Of Object", {});

class HeldObjectOfObject extends DeclaredFunction<DataOf<typeof heldObjectOfObjectKind>> {
  readonly of = "heldObjectOfObject";
  readonly membersTaken = objectMembers;
  readonly membersGiven = rowMembersOf(heldObjectSchema);

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const object = untypedObjectOf(member);
    if (object === undefined) return [];
    return [encodeObject(heldObjectSchema, { schema: new LinkValue(object.kind), object: new LinkValue(object.link) })];
  }
}

export type MemberFunction = ObjectOfBlob | RowOfSchema | HeldObjectOfObject;

export type { HeldObjectOfObject, ObjectOfBlob, RowOfSchema };

export const kindsOfMemberFunctions = {
  objectOfBlob: kindOf(objectOfBlobKind, ObjectOfBlob),
  rowOfSchema: kindOf(rowOfSchemaKind, RowOfSchema),
  heldObjectOfObject: kindOf(heldObjectOfObjectKind, HeldObjectOfObject),
};

export const objectOfBlob: ObjectOfBlob = new ObjectOfBlob(encodeObject(objectOfBlobKind, {}), new LinkedObjects([]));

export const rowOfSchema = (rowSchema: SchemaObject): RowOfSchema =>
  new RowOfSchema(
    encodeObject(rowOfSchemaKind, { rowSchema: linkTo(rowSchema) }),
    new LinkedObjects([], [], [rowSchema]),
  );

export const heldObjectOfObject: HeldObjectOfObject = new HeldObjectOfObject(
  encodeObject(heldObjectOfObjectKind, {}),
  new LinkedObjects([]),
);
