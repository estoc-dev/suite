import {
  type Bytes,
  type Link,
  linksIn,
  type Reader,
  readBlob,
  SchemaObject,
  schemaRoot,
  TypedObject,
  untypedObjectOf,
  type ValueMap,
} from "@estoc/object";
import type { Blobs } from "./collection.ts";
import type { RowsExpression } from "./formula.ts";
import { RowsOfEachGroup, RowsOfGroup } from "./groups.ts";
import { HeldBlobs, PlacedBlobs } from "./held-blobs.ts";
import {
  RowsJoinedAt,
  RowsJoinedAtClosureOf,
  RowsJoinedAtLinksOf,
  RowsJoinedWhere,
  RowsLeftJoinedWhere,
} from "./joins.ts";
import { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin } from "./kept-rows.ts";
import { type DeclaringClass, LinkedObjects } from "./linked-objects.ts";
import { HeldObjectOfObject, type MemberFunction, ObjectOfBlob, RowOfSchema } from "./member-functions.ts";
import { MembersOf } from "./members-of.ts";
import { RowsOrderedBy } from "./ordering.ts";
import { LinkRows, RowsOfFunction } from "./rows-of-collection.ts";
import { MembersLinkedAt, RowsTaking } from "./taken-fields.ts";
import { RowsUnnestedAt } from "./unnesting.ts";

type ClassesOf<U extends { readonly of: string; readonly object: TypedObject }, T> = {
  readonly [K in U["of"]]: DeclaringClass<Extract<U, { readonly of: K }>["object"]["data"], T>;
};

const classesOfRows: ClassesOf<RowsExpression, Blobs> = {
  heldBlobs: HeldBlobs,
  placedBlobs: PlacedBlobs,
  membersOf: MembersOf,
  rowsOfFunction: RowsOfFunction,
  linkRows: LinkRows,
  membersLinkedAt: MembersLinkedAt,
  rowsWhere: RowsWhere,
  rowsTaking: RowsTaking,
  rowsUnion: RowsUnion,
  rowsJoinedAt: RowsJoinedAt,
  rowsJoinedAtLinksOf: RowsJoinedAtLinksOf,
  rowsJoinedAtClosureOf: RowsJoinedAtClosureOf,
  rowsJoinedWhere: RowsJoinedWhere,
  rowsLeftJoinedWhere: RowsLeftJoinedWhere,
  rowsOrderedBy: RowsOrderedBy,
  rowsUnnestedAt: RowsUnnestedAt,
  rowsWithin: RowsWithin,
  rowsAtMost: RowsAtMost,
  rowsLacking: RowsLacking,
  rowsOfGroup: RowsOfGroup,
  rowsOfEachGroup: RowsOfEachGroup,
};

const classesOfFunctions: ClassesOf<MemberFunction, MemberFunction> = {
  objectOfBlob: ObjectOfBlob,
  rowOfSchema: RowOfSchema,
  heldObjectOfObject: HeldObjectOfObject,
};

const classNamedBy = <T>(
  classes: { readonly [of: string]: DeclaringClass<ValueMap, T> },
  kind: Link<unknown> | undefined,
): DeclaringClass<ValueMap, T> | undefined => Object.values(classes).find(({ schema }) => schema.link === kind);

/**
 * why: a blob that is none of what is told apart here is left out and not refused, as the constructor of each
 * kind refuses a link that leads to none of what it reads at it.
 */
async function objectsLinkedBy(
  reader: Reader,
  { schemasLinked = [] }: DeclaringClass<ValueMap, unknown>,
  { data }: TypedObject,
): Promise<LinkedObjects> {
  const collections: Blobs[] = [];
  const objects: TypedObject[] = [];
  const schemas: SchemaObject[] = [];
  const functions: MemberFunction[] = [];
  for (const link of linksIn(data)) {
    const blob = await readBlob(reader, link);
    const objectKind = untypedObjectOf(blob)?.kind;
    const classOfRows = classNamedBy(classesOfRows, objectKind);
    const classOfFunction = classNamedBy(classesOfFunctions, objectKind);
    const schemaLinked = schemasLinked.find((schema) => schema.link === objectKind);
    if (classOfRows !== undefined) collections.push(await declaredOfClass(reader, classOfRows, blob));
    else if (classOfFunction !== undefined) functions.push(await declaredOfClass(reader, classOfFunction, blob));
    else if (schemaLinked !== undefined) objects.push(new TypedObject(blob, schemaLinked));
    else if (objectKind === schemaRoot.link) schemas.push(new SchemaObject(blob));
  }
  return new LinkedObjects(collections, objects, schemas, functions);
}

async function declaredOfClass<T>(
  reader: Reader,
  declaring: DeclaringClass<ValueMap, T>,
  blob: Bytes<never>,
): Promise<T> {
  const object = new TypedObject(blob, declaring.schema);
  return declaring.declaredOf(object, await objectsLinkedBy(reader, declaring, object));
}

export async function rowsDeclaredAt(reader: Reader, link: Link<unknown>): Promise<Blobs> {
  const blob = await readBlob(reader, link);
  const declaring = classNamedBy(classesOfRows, untypedObjectOf(blob)?.kind);
  if (declaring === undefined) throw new Error(`the blob at ${link} is no object of a schema that declares rows`);
  return declaredOfClass(reader, declaring, blob);
}
