import {
  type Bytes,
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
import { type Blobs, Objects, Rows } from "./collection.ts";
import { blobsOfDeclaration, kindOf, type LinkedValue, linkTo } from "./linked-objects.ts";
import { blobMembers, type Members, objectMembers, rowMembersOf } from "./members.ts";
import { MembersOf } from "./members-of.ts";

/**
 * - why: an object of its own that links to nothing of the collection it is run on, so one function is told
 *   once and run on any collection whose members it takes.
 * - why: a protected member, and the class of each function exported as a type alone, so the compiler takes
 *   no object written out for a function.
 * - must: a function gives among `linkedValues` each value its object links to.
 */
abstract class DeclaredFunction<D extends ValueMap = ValueMap> {
  abstract readonly of: string;
  abstract readonly membersTaken: Members;
  abstract readonly membersGiven: Members;
  abstract readonly object: TypedObject<D>;
  protected abstract get linkedValues(): readonly LinkedValue[];

  get blobs(): Bytes<unknown>[] {
    return blobsOfDeclaration(this.object, this.linkedValues);
  }

  /** why: given the bytes of the member and no reader, so what it gives is settled by the link of the member. */
  abstract membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[];

  abstract membersOf(collection: Blobs): Blobs;
}

const objectOfBlobKind = schema("Object Of Blob", {});

class ObjectOfBlob extends DeclaredFunction<DataOf<typeof objectOfBlobKind>> {
  readonly of = "objectOfBlob";
  readonly membersTaken = blobMembers;
  readonly membersGiven = objectMembers;
  protected readonly linkedValues = [];
  readonly object = encodeObject(objectOfBlobKind, {});

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const object = untypedObjectOf(member);
    return object === undefined ? [] : [object];
  }

  membersOf(collection: Blobs): Objects {
    return new Objects(new MembersOf(collection, this));
  }
}

const rowOfSchemaKind = schema("Row Of Schema", { rowSchema: link() });

class RowOfSchema<G extends ValueMap = ValueMap> extends DeclaredFunction<DataOf<typeof rowOfSchemaKind>> {
  readonly of = "rowOfSchema";
  readonly membersTaken = blobMembers;
  readonly rowSchema: SchemaObject<G>;
  readonly membersGiven: Members;
  readonly object: TypedObject<DataOf<typeof rowOfSchemaKind>>;

  constructor(rowSchema: SchemaObject<G>) {
    super();
    this.rowSchema = rowSchema;
    this.membersGiven = rowMembersOf(rowSchema);
    this.object = encodeObject(rowOfSchemaKind, { rowSchema: linkTo(rowSchema) });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.rowSchema];
  }

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const row = objectFitting(member, this.rowSchema);
    return row === undefined ? [] : [row];
  }

  membersOf(collection: Blobs): Rows<G> {
    return new Rows(new MembersOf(collection, this));
  }
}

export const heldObjectSchema = schema("Held Object", { schema: link(), object: link() });

export type HeldObjectData = DataOf<typeof heldObjectSchema>;

const heldObjectOfObjectKind = schema("Held Object Of Object", {});

class HeldObjectOfObject extends DeclaredFunction<DataOf<typeof heldObjectOfObjectKind>> {
  readonly of = "heldObjectOfObject";
  readonly membersTaken = objectMembers;
  readonly membersGiven = rowMembersOf(heldObjectSchema);
  protected readonly linkedValues = [];
  readonly object = encodeObject(heldObjectOfObjectKind, {});

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const object = untypedObjectOf(member);
    if (object === undefined) return [];
    return [encodeObject(heldObjectSchema, { schema: new LinkValue(object.kind), object: new LinkValue(object.link) })];
  }

  membersOf(collection: Blobs): Rows<HeldObjectData> {
    return new Rows(new MembersOf(collection, this));
  }
}

export type MemberFunction = ObjectOfBlob | RowOfSchema | HeldObjectOfObject;

export type { HeldObjectOfObject, ObjectOfBlob, RowOfSchema };

export const kindsOfMemberFunctions = {
  objectOfBlob: kindOf(objectOfBlobKind, () => new ObjectOfBlob()),
  rowOfSchema: kindOf(rowOfSchemaKind, ({ data }, linked) => new RowOfSchema(linked.schemaAt(data.rowSchema))),
  heldObjectOfObject: kindOf(heldObjectOfObjectKind, () => new HeldObjectOfObject()),
};

export const objectOfBlob: ObjectOfBlob = new ObjectOfBlob();

export const rowOfSchema = <G extends ValueMap>(rowSchema: SchemaObject<G>): RowOfSchema<G> =>
  new RowOfSchema(rowSchema);

export const heldObjectOfObject: HeldObjectOfObject = new HeldObjectOfObject();
