import {
  decodeObjectAt,
  decodeSchemaObject,
  type EncodedObject,
  type Link,
  linksIn,
  namedSchemaAt,
  type Reader,
  readBlob,
  rootSchema,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import { kindsOfBlobRows } from "./blob-rows.ts";
import type { KindOfRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { kindsOfGroupRows } from "./groups.ts";
import { kindsOfJoinedRows } from "./joins.ts";
import { kindsOfKeptRows } from "./kept-rows.ts";
import { LinkedObjects } from "./linked-objects.ts";
import { kindsOfOrderedRows } from "./ordering.ts";
import { Rows } from "./rows.ts";
import { kindsOfRowsOfLinks } from "./rows-of-links.ts";
import { kindsOfTakenRows } from "./taken-fields.ts";
import { kindsOfUnnestedRows } from "./unnesting.ts";

const kindsOfRows: {
  readonly [K in RowsExpression["of"]]: KindOfRows<Extract<RowsExpression, { readonly of: K }>>;
} = {
  ...kindsOfBlobRows,
  ...kindsOfRowsOfLinks,
  ...kindsOfKeptRows,
  ...kindsOfTakenRows,
  ...kindsOfJoinedRows,
  ...kindsOfOrderedRows,
  ...kindsOfUnnestedRows,
  ...kindsOfGroupRows,
};

const kindOfSchema = (schemaNamed: Link<unknown> | undefined): KindOfRows<RowsExpression> | undefined =>
  Object.values(kindsOfRows).find(({ schema }) => schema.link === schemaNamed);

/**
 * why: a blob that is none of what is told apart here is left out and not refused, as the rows of the kind
 * refuse a link that leads to none of what they read at it.
 */
async function objectsLinkedBy(
  reader: Reader,
  { schemasLinked }: KindOfRows,
  { data }: EncodedObject,
): Promise<LinkedObjects> {
  const rows: RowsExpression[] = [];
  const objects: EncodedObject[] = [];
  const schemas: SchemaObject[] = [];
  for (const link of linksIn(data)) {
    const bytes = await readBlob(reader, link);
    const schemaNamed = namedSchemaAt(link, bytes);
    const kind = kindOfSchema(schemaNamed);
    const schemaLinked = schemasLinked.find((schema) => schema.link === schemaNamed);
    if (kind !== undefined) rows.push(await rowsOfKind(reader, kind, link, bytes));
    else if (schemaLinked !== undefined) objects.push(decodeObjectAt(link, bytes, schemaLinked));
    else if (schemaNamed === rootSchema.link) schemas.push(decodeSchemaObject(bytes));
  }
  return new LinkedObjects(rows, objects, schemas);
}

async function rowsOfKind(
  reader: Reader,
  kind: KindOfRows<RowsExpression>,
  link: Link<unknown>,
  bytes: Uint8Array,
): Promise<RowsExpression> {
  const object = decodeObjectAt(link, bytes, kind.schema);
  return kind.rowsDeclaredBy(bytes, await objectsLinkedBy(reader, kind, object));
}

export async function rowsDeclaredAt(reader: Reader, link: Link<unknown>): Promise<Rows<ValueMap>> {
  const bytes = await readBlob(reader, link);
  const kind = kindOfSchema(namedSchemaAt(link, bytes));
  if (kind === undefined) throw new Error(`the blob at ${link} is no object of a schema that declares rows`);
  return new Rows(await rowsOfKind(reader, kind, link, bytes));
}
