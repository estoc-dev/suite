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
import type { RowsExpression } from "./expression.ts";
import { kindOf, LinkedObjects, linkTo } from "./linked-objects.ts";

declare const takenType: unique symbol;

/**
 * why: named by a symbol that the package does not export, so a collection of what a function gives is made
 * where an expression runs it on a collection, of that expression alone.
 */
export const collectionGivenBy = Symbol("collectionGivenBy");

/**
 * - why: an object of its own that links to nothing of the collection it is run on, so one function is told
 *   once and run on any collection that it takes.
 * - why: a private field, and the class of each function exported as a type alone, so the compiler takes no
 *   object written out for a function.
 * - why: `T` is told by a field that takes it and not by `takes`, as the types take the parameter of a method,
 *   and what a type predicate tells, to vary as the class does, so a function of objects would be run on blobs.
 */
abstract class DeclaredFunction<in T extends Blobs, out C extends Blobs> {
  // why: under a symbol that is not exported, as the field tells the types what the function takes, and holds
  // nothing to read.
  declare readonly [takenType]: (collection: T) => void;
  abstract readonly of: string;
  readonly object: TypedObject;
  readonly #linkedObjects: LinkedObjects;

  constructor(object: TypedObject, linked: LinkedObjects) {
    this.object = object;
    this.#linkedObjects = linked;
  }

  get blobs(): Bytes<unknown>[] {
    return this.#linkedObjects.blobsWith(this.object);
  }

  abstract takes(collection: Blobs): boolean;

  abstract [collectionGivenBy](expression: RowsExpression): C;

  /** why: given the bytes of the member and no reader, so what it gives is settled by the link of the member. */
  abstract membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[];
}

const objectOfBlobKind = schema("Object Of Blob", {});

class ObjectOfBlob extends DeclaredFunction<Blobs, Objects> {
  readonly of = "objectOfBlob";

  constructor() {
    super(encodeObject(objectOfBlobKind, {}), new LinkedObjects([]));
  }

  takes(_collection: Blobs): boolean {
    return true;
  }

  [collectionGivenBy](expression: RowsExpression): Objects {
    return new Objects(expression);
  }

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const object = untypedObjectOf(member);
    return object === undefined ? [] : [object];
  }
}

const rowOfSchemaKind = schema("Row Of Schema", { rowSchema: link() });

class RowOfSchema<G extends ValueMap = ValueMap> extends DeclaredFunction<Blobs, Rows<G>> {
  readonly of = "rowOfSchema";
  readonly rowSchema: SchemaObject<G>;

  constructor(rowSchema: SchemaObject<G>) {
    super(encodeObject(rowOfSchemaKind, { rowSchema: linkTo(rowSchema) }), new LinkedObjects([], [], [rowSchema]));
    this.rowSchema = rowSchema;
  }

  takes(_collection: Blobs): boolean {
    return true;
  }

  [collectionGivenBy](expression: RowsExpression): Rows<G> {
    return new Rows(expression, this.rowSchema);
  }

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const row = objectFitting(member, this.rowSchema);
    return row === undefined ? [] : [row];
  }
}

export const heldObjectSchema = schema("Held Object", { schema: link(), object: link() });

export type HeldObjectData = DataOf<typeof heldObjectSchema>;

const heldObjectOfObjectKind = schema("Held Object Of Object", {});

class HeldObjectOfObject extends DeclaredFunction<Objects, Rows<HeldObjectData>> {
  readonly of = "heldObjectOfObject";

  constructor() {
    super(encodeObject(heldObjectOfObjectKind, {}), new LinkedObjects([]));
  }

  takes(collection: Blobs): boolean {
    return collection instanceof Objects;
  }

  [collectionGivenBy](expression: RowsExpression): Rows<HeldObjectData> {
    return new Rows(expression, heldObjectSchema);
  }

  membersGivenOf(member: Bytes<unknown>): readonly UntypedObject[] {
    const object = untypedObjectOf(member);
    if (object === undefined) return [];
    return [encodeObject(heldObjectSchema, { schema: new LinkValue(object.kind), object: new LinkValue(object.link) })];
  }
}

export type MemberFunction = ObjectOfBlob | RowOfSchema | HeldObjectOfObject;

export type { DeclaredFunction, HeldObjectOfObject, ObjectOfBlob, RowOfSchema };

export const kindsOfMemberFunctions = {
  objectOfBlob: kindOf(objectOfBlobKind, () => new ObjectOfBlob()),
  rowOfSchema: kindOf(rowOfSchemaKind, ({ data }, linked) => new RowOfSchema(linked.schemaAt(data.rowSchema))),
  heldObjectOfObject: kindOf(heldObjectOfObjectKind, () => new HeldObjectOfObject()),
};

/**
 * why: made where it is run and not once at the top of the module, as this module loads that of the linked objects,
 * which loads it in turn by way of the collections, so `LinkedObjects` may come after it.
 */
export const objectOfBlob = (): ObjectOfBlob => new ObjectOfBlob();

/** why: made where it is run, as `objectOfBlob` is. */
export const heldObjectOfObject = (): HeldObjectOfObject => new HeldObjectOfObject();

export const rowOfSchema = <G extends ValueMap>(rowSchema: SchemaObject<G>): RowOfSchema<G> =>
  new RowOfSchema(rowSchema);
