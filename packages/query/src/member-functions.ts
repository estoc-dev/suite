import { type Bytes, blobsOf, encodeObject, type SchemaObject, TypedObject, type ValueMap } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { LinkedObjects, linkTo } from "./linked-objects.ts";
import { blobMembers, type Members, objectMembers, rowMembersOf } from "./members.ts";
import type { NamedFunction } from "./named-function.ts";
import { requireFieldIn } from "./row-fields.ts";

/**
 * why: an object of its own that links to nothing of the collection it is run on, so one function is told
 * once and run on any collection whose members it takes.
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
}

const objectOfBlobKind = schema("Object Of Blob", {});

class ObjectOfBlob extends DeclaredFunction<DataOf<typeof objectOfBlobKind>> {
  readonly of = "objectOfBlob";
  readonly membersTaken = blobMembers;
  readonly membersGiven = objectMembers;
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
}

export const heldObjectSchema = schema("Held Object", { schema: link(), object: link() });

export type HeldObjectData = DataOf<typeof heldObjectSchema>;

const heldObjectOfObjectKind = schema("Held Object Of Object", {});

class HeldObjectOfObject extends DeclaredFunction<DataOf<typeof heldObjectOfObjectKind>> {
  readonly of = "heldObjectOfObject";
  readonly membersTaken = objectMembers;
  readonly membersGiven = rowMembersOf(heldObjectSchema);
}

const rowsOfNamedFunctionKind = schema("Rows Of Named Function", { name: string(), rowSchema: link() });

/**
 * why: holds the name and not the function, since a queryable keeps the rows of a blob under the name and
 * runs the function its `FunctionTable` holds under it.
 */
class RowsOfNamedFunction extends DeclaredFunction<DataOf<typeof rowsOfNamedFunctionKind>> {
  readonly of = "rowsOfNamedFunction";
  readonly membersTaken = blobMembers;
  readonly rowSchema: SchemaObject;
  readonly membersGiven: Members;

  constructor(object: TypedObject<DataOf<typeof rowsOfNamedFunctionKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.rowSchema = linked.schemaAt(object.data.rowSchema);
    requireFieldIn(this.rowSchema);
    this.membersGiven = rowMembersOf(this.rowSchema);
  }
}

export type MemberFunction = ObjectOfBlob | RowOfSchema | HeldObjectOfObject | RowsOfNamedFunction;

export interface KindOfFunction {
  readonly schema: SchemaObject;
  functionDeclaredBy(
    blob: Bytes<never>,
    linkedBy: (object: TypedObject) => Promise<LinkedObjects>,
  ): Promise<MemberFunction>;
}

function kindOfFunction<D extends ValueMap>(
  schema: SchemaObject<D>,
  Declared: new (object: TypedObject<D>, linked: LinkedObjects) => MemberFunction,
): KindOfFunction {
  return {
    schema,
    async functionDeclaredBy(blob, linkedBy) {
      const object = new TypedObject(blob, schema);
      return new Declared(object, await linkedBy(object));
    },
  };
}

export const kindsOfFunctions: readonly KindOfFunction[] = [
  kindOfFunction(objectOfBlobKind, ObjectOfBlob),
  kindOfFunction(rowOfSchemaKind, RowOfSchema),
  kindOfFunction(heldObjectOfObjectKind, HeldObjectOfObject),
  kindOfFunction(rowsOfNamedFunctionKind, RowsOfNamedFunction),
];

export const objectOfBlob: ObjectOfBlob = new ObjectOfBlob(encodeObject(objectOfBlobKind, {}), new LinkedObjects([]));

export const heldObjectOfObject: HeldObjectOfObject = new HeldObjectOfObject(
  encodeObject(heldObjectOfObjectKind, {}),
  new LinkedObjects([]),
);

export const rowOfSchema = (rowSchema: SchemaObject): RowOfSchema =>
  new RowOfSchema(
    encodeObject(rowOfSchemaKind, { rowSchema: linkTo(rowSchema) }),
    new LinkedObjects([], [], [rowSchema]),
  );

export const rowsOfNamedFunction = <F extends ValueMap>({ name, rows }: NamedFunction<F>): RowsOfNamedFunction =>
  new RowsOfNamedFunction(
    encodeObject(rowsOfNamedFunctionKind, { name, rowSchema: linkTo(rows) }),
    new LinkedObjects([], [], [rows]),
  );

export type { HeldObjectOfObject, ObjectOfBlob, RowOfSchema, RowsOfNamedFunction };
