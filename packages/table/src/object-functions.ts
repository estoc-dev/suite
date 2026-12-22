import { Blob, DecodedObject, ObjectValue, objectFormat, SchemaObject } from "@estoc/object";
import { type Blobs, requireRows } from "@estoc/query";
import {
  joined,
  readBytes,
  type Sql,
  type SqliteConnection,
  type SqliteValue,
  sql,
  verbatim,
} from "@estoc/store/sqlite";
import { columnOf, fieldNamesOf } from "./columns.ts";
import { valueKeptAs } from "./field-value.ts";

function encodeRow([schemaBytes, ...fieldValues]: readonly SqliteValue[]): Blob {
  const rowSchema = new SchemaObject(new Blob(readBytes(schemaBytes)));
  const members = fieldNamesOf(rowSchema).flatMap((fieldName, at) => {
    const fieldValue = fieldValues[at] ?? null;
    return fieldValue === null ? [] : [[fieldName, valueKeptAs(rowSchema, fieldName, fieldValue)] as const];
  });
  return new Blob(objectFormat.encode(new ObjectValue(rowSchema.link, Object.fromEntries(members))));
}

const [linkOfObject, bytesOfObject, linksOfBytes] = ["link_of_object", "bytes_of_object", "links_of_bytes"] as const;

export function defineObjectFunctionsOn(connection: SqliteConnection): void {
  connection.defineFunctionNamed(linkOfObject, (values) => encodeRow(values).link);
  connection.defineFunctionNamed(bytesOfObject, (values) => encodeRow(values).bytes);
  connection.defineFunctionNamed(linksOfBytes, ([bytes]) =>
    JSON.stringify(new DecodedObject(new Blob(readBytes(bytes))).links),
  );
}

function sqlOfRow(functionName: string, rowSchema: SchemaObject, row: Sql): Sql {
  const fields = fieldNamesOf(rowSchema).map((fieldName) => sql`, ${row}.${columnOf(fieldName)}`);
  return sql`${verbatim(functionName)}(${rowSchema.bytes} ${joined(fields, "")})`;
}

/**
 * why: worked out in the statement, so what compares, joins at or takes the link of a row given of
 * others reads it there, as it does that of an object.
 */
export function sqlLinked(collection: Blobs, rows: Sql): Sql {
  requireRows(collection);
  return sql`
    SELECT ${sqlOfRow(linkOfObject, collection.rowSchema, verbatim("derived"))} AS ${columnOf()}, derived.*
    FROM (${rows}) derived`;
}

export const sqlBlobsOf = (rowSchema: SchemaObject, rows: Sql): Sql => sql`
  SELECT encoded.${columnOf()} AS link, ${sqlOfRow(bytesOfObject, rowSchema, verbatim("encoded"))} AS bytes
  FROM (${rows}) encoded`;

/** must: `objects` is a relation of the link and the bytes of objects. */
export const sqlLinksHeldIn = (objects: Sql): Sql => sql`
  SELECT holding.link AS object, held.value AS link
  FROM ${objects} holding JOIN json_each(${verbatim(linksOfBytes)}(holding.bytes)) held`;
