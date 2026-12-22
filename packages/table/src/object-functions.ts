import { Blob, DecodedObject, ObjectValue, objectFormat, SchemaObject } from "@estoc/object";
import { type Blobs, requireRows } from "@estoc/query";
import {
  joined,
  readBytes,
  readText,
  type Sql,
  type SqliteConnection,
  type SqliteValue,
  sql,
  verbatim,
} from "@estoc/store/sqlite";
import { columnOf, fieldNamesOf } from "./columns.ts";
import { valueKeptAs } from "./field-value.ts";

function encodeRow(rowSchema: SchemaObject, fieldValues: readonly SqliteValue[]): Blob {
  const members = fieldNamesOf(rowSchema).flatMap((fieldName, at) => {
    const fieldValue = fieldValues[at] ?? null;
    return fieldValue === null ? [] : [[fieldName, valueKeptAs(rowSchema, fieldName, fieldValue)] as const];
  });
  return new Blob(objectFormat.encode(new ObjectValue(rowSchema.link, Object.fromEntries(members))));
}

const [linkOfObject, bytesOfObject, linksOfBytes] = ["link_of_object", "bytes_of_object", "links_of_bytes"] as const;

export function defineObjectFunctionsOn(connection: SqliteConnection): void {
  const rowSchemas = new Map<string, SchemaObject>();
  // why: SQLite calls a function for each row, and decoding the schema takes longer than encoding the row.
  const readRowSchema = (link: string, bytes: Uint8Array): SchemaObject => {
    const rowSchema = rowSchemas.get(link) ?? new SchemaObject(new Blob(bytes));
    rowSchemas.set(link, rowSchema);
    return rowSchema;
  };
  const encodeRowOf = ([schemaLink, schemaBytes, ...fieldValues]: readonly SqliteValue[]): Blob =>
    encodeRow(readRowSchema(readText(schemaLink), readBytes(schemaBytes)), fieldValues);
  connection.defineFunctionNamed(linkOfObject, (values) => encodeRowOf(values).link);
  connection.defineFunctionNamed(bytesOfObject, (values) => encodeRowOf(values).bytes);
  connection.defineFunctionNamed(linksOfBytes, ([bytes]) =>
    JSON.stringify(new DecodedObject(new Blob(readBytes(bytes))).links),
  );
}

function sqlOfRow(functionName: string, rowSchema: SchemaObject, row: Sql): Sql {
  const fields = fieldNamesOf(rowSchema).map((fieldName) => sql`, ${row}.${columnOf(fieldName)}`);
  return sql`${verbatim(functionName)}(${rowSchema.link}, ${rowSchema.bytes} ${joined(fields, "")})`;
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
