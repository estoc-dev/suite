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
} from "@estoc/object";
import { kindsOfBlobRows } from "./blob-rows.ts";
import { type Blobs, collectionOf } from "./collection.ts";
import type { RowsExpression } from "./expression.ts";
import { kindsOfGroupRows } from "./groups.ts";
import { kindsOfJoinedRows } from "./joins.ts";
import { kindsOfKeptRows } from "./kept-rows.ts";
import { type Kind, LinkedObjects } from "./linked-objects.ts";
import { kindsOfMemberFunctions, type MemberFunction } from "./member-functions.ts";
import { kindsOfMembersOf } from "./members-of.ts";
import { kindsOfOrderedRows } from "./ordering.ts";
import { kindsOfRowsOfCollection } from "./rows-of-collection.ts";
import { kindsOfTakenRows } from "./taken-fields.ts";
import { kindsOfUnnestedRows } from "./unnesting.ts";

const kindsOfRows: {
  readonly [K in RowsExpression["of"]]: Kind<Extract<RowsExpression, { readonly of: K }>>;
} = {
  ...kindsOfBlobRows,
  ...kindsOfMembersOf,
  ...kindsOfRowsOfCollection,
  ...kindsOfKeptRows,
  ...kindsOfTakenRows,
  ...kindsOfJoinedRows,
  ...kindsOfOrderedRows,
  ...kindsOfUnnestedRows,
  ...kindsOfGroupRows,
};

const kindsOfFunctions: {
  readonly [K in MemberFunction["of"]]: Kind<Extract<MemberFunction, { readonly of: K }>>;
} = kindsOfMemberFunctions;

const kindNamedBy = <T>(kinds: { readonly [of: string]: Kind<T> }, kind: Link<unknown> | undefined) =>
  Object.values(kinds).find(({ schema }) => schema.link === kind);

/**
 * why: a blob that is none of what is told apart here is left out and not refused, as the constructor of each
 * kind refuses a link that leads to none of what it reads at it.
 */
async function objectsLinkedBy(
  reader: Reader,
  { schemasLinked }: Kind<unknown>,
  { data }: TypedObject,
): Promise<LinkedObjects> {
  const collections: Blobs[] = [];
  const objects: TypedObject[] = [];
  const schemas: SchemaObject[] = [];
  const functions: MemberFunction[] = [];
  for (const link of linksIn(data)) {
    const blob = await readBlob(reader, link);
    const objectKind = untypedObjectOf(blob)?.kind;
    const kindOfRows = kindNamedBy<RowsExpression>(kindsOfRows, objectKind);
    const kindOfFunction = kindNamedBy<MemberFunction>(kindsOfFunctions, objectKind);
    const schemaLinked = schemasLinked.find((schema) => schema.link === objectKind);
    if (kindOfRows !== undefined) collections.push(collectionOf(await declaredOfKind(reader, kindOfRows, blob)));
    else if (kindOfFunction !== undefined) functions.push(await declaredOfKind(reader, kindOfFunction, blob));
    else if (schemaLinked !== undefined) objects.push(new TypedObject(blob, schemaLinked));
    else if (objectKind === schemaRoot.link) schemas.push(new SchemaObject(blob));
  }
  return new LinkedObjects(collections, objects, schemas, functions);
}

function declaredOfKind<T>(reader: Reader, kind: Kind<T>, blob: Bytes<never>): Promise<T> {
  return kind.declaredBy(blob, (object) => objectsLinkedBy(reader, kind, object));
}

export async function rowsDeclaredAt(reader: Reader, link: Link<unknown>): Promise<Blobs> {
  const blob = await readBlob(reader, link);
  const kind = kindNamedBy<RowsExpression>(kindsOfRows, untypedObjectOf(blob)?.kind);
  if (kind === undefined) throw new Error(`the blob at ${link} is no object of a schema that declares rows`);
  return collectionOf(await declaredOfKind(reader, kind, blob));
}
