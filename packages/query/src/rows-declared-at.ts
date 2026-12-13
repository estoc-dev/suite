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
import { Collection } from "./collection.ts";
import type { KindOfRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { kindsOfGroupRows } from "./groups.ts";
import { kindsOfJoinedRows } from "./joins.ts";
import { kindsOfKeptRows } from "./kept-rows.ts";
import { LinkedObjects } from "./linked-objects.ts";
import { type KindOfFunction, kindsOfFunctions, type MemberFunction } from "./member-functions.ts";
import { kindsOfMembersOf } from "./members-of.ts";
import { kindsOfOrderedRows } from "./ordering.ts";
import { kindsOfTakenRows } from "./taken-fields.ts";
import { kindsOfUnnestedRows } from "./unnesting.ts";

const kindsOfRows: {
  readonly [K in RowsExpression["of"]]: KindOfRows<Extract<RowsExpression, { readonly of: K }>>;
} = {
  ...kindsOfBlobRows,
  ...kindsOfMembersOf,
  ...kindsOfKeptRows,
  ...kindsOfTakenRows,
  ...kindsOfJoinedRows,
  ...kindsOfOrderedRows,
  ...kindsOfUnnestedRows,
  ...kindsOfGroupRows,
};

const kindOfSchema = (kind: Link<unknown> | undefined): KindOfRows<RowsExpression> | undefined =>
  Object.values(kindsOfRows).find(({ schema }) => schema.link === kind);

const kindOfFunctionOf = (kind: Link<unknown> | undefined): KindOfFunction | undefined =>
  kindsOfFunctions.find(({ schema }) => schema.link === kind);

/**
 * why: a blob that is none of what is told apart here is left out and not refused, as the rows of the kind
 * refuse a link that leads to none of what they read at it.
 */
async function objectsLinkedBy(
  reader: Reader,
  schemasLinked: readonly SchemaObject[],
  { data }: TypedObject,
): Promise<LinkedObjects> {
  const rows: RowsExpression[] = [];
  const objects: TypedObject[] = [];
  const schemas: SchemaObject[] = [];
  const functions: MemberFunction[] = [];
  for (const link of linksIn(data)) {
    const blob = await readBlob(reader, link);
    const objectKind = untypedObjectOf(blob)?.kind;
    const kind = kindOfSchema(objectKind);
    const kindOfFunction = kindOfFunctionOf(objectKind);
    const schemaLinked = schemasLinked.find((schema) => schema.link === objectKind);
    if (kind !== undefined) rows.push(await rowsOfKind(reader, kind, blob));
    else if (kindOfFunction !== undefined)
      functions.push(await kindOfFunction.functionDeclaredBy(blob, (object) => objectsLinkedBy(reader, [], object)));
    else if (schemaLinked !== undefined) objects.push(new TypedObject(blob, schemaLinked));
    else if (objectKind === schemaRoot.link) schemas.push(new SchemaObject(blob));
  }
  return new LinkedObjects(rows, objects, schemas, functions);
}

function rowsOfKind(reader: Reader, kind: KindOfRows<RowsExpression>, blob: Bytes<never>): Promise<RowsExpression> {
  return kind.rowsDeclaredBy(blob, (object) => objectsLinkedBy(reader, kind.schemasLinked, object));
}

export async function rowsDeclaredAt(reader: Reader, link: Link<unknown>): Promise<Collection<Bytes<unknown>>> {
  const blob = await readBlob(reader, link);
  const kind = kindOfSchema(untypedObjectOf(blob)?.kind);
  if (kind === undefined) throw new Error(`the blob at ${link} is no object of a schema that declares rows`);
  return new Collection(await rowsOfKind(reader, kind, blob));
}
