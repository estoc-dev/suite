import { DecodedObject, ObjectValue, objectFormat, type SchemaObject } from "@estoc/object";
import { type Query, requireRowQuery } from "@estoc/query";
import {
  joined,
  readBytes,
  readLink,
  readText,
  type Sql,
  type SqliteConnection,
  type SqliteValue,
  sql,
  verbatim,
} from "@estoc/store/sqlite";
import { columnOf, fieldNamesOf } from "./columns.ts";
import { valueKeptAs } from "./field-value.ts";

function encodeRow([schemaLink, fieldsText, ...fieldValues]: readonly SqliteValue[]): DecodedObject {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: `sqlOfRow` writes the fields of a schema here.
  const fields = JSON.parse(readText(fieldsText)) as SchemaObject["fields"];
  const members = Object.entries(fields).flatMap(([fieldName, field], at) => {
    const fieldValue = fieldValues[at] ?? null;
    return fieldValue === null ? [] : [[fieldName, valueKeptAs(field, fieldValue)] as const];
  });
  return new DecodedObject(objectFormat.encode(new ObjectValue(readLink(schemaLink), Object.fromEntries(members))));
}

const [linkOfObject, bytesOfObject, linksOfBytes] = ["link_of_object", "bytes_of_object", "links_of_bytes"] as const;

export function defineObjectFunctionsOn(connection: SqliteConnection): void {
  connection.defineFunctionNamed(linkOfObject, (values) => encodeRow(values).link);
  connection.defineFunctionNamed(bytesOfObject, (values) => encodeRow(values).bytes);
  connection.defineFunctionNamed(linksOfBytes, ([bytes]) => JSON.stringify(new DecodedObject(readBytes(bytes)).links));
}

function sqlOfRow(functionName: string, rowSchema: SchemaObject, row: Sql, ...linkNames: readonly string[]): Sql {
  const fieldValues = fieldNamesOf(rowSchema).map((fieldName) => sql`, ${row}.${columnOf(...linkNames, fieldName)}`);
  const fieldsText = JSON.stringify(rowSchema.fields);
  return sql`${verbatim(functionName)}(${rowSchema.link}, ${fieldsText} ${joined(fieldValues, "")})`;
}

/**
 * why: worked out in the statement, so what compares, joins at or takes the link of a row given of
 * others reads it there, as it does that of an object.
 */
export function sqlLinked(query: Query, rows: Sql, ...linkNames: readonly string[]): Sql {
  requireRowQuery(query);
  return sql`
    SELECT ${sqlOfRow(linkOfObject, query.rowSchema, verbatim("derived"), ...linkNames)} AS ${columnOf(...linkNames)}, derived.*
    FROM (${rows}) derived`;
}

export const sqlBlobsOf = (rowSchema: SchemaObject, rows: Sql): Sql => sql`
  SELECT encoded.${columnOf()} AS link, ${sqlOfRow(bytesOfObject, rowSchema, verbatim("encoded"))} AS bytes
  FROM (${rows}) encoded`;

/** must: `objects` is a relation of the link and the bytes of objects. */
export const sqlLinksHeldIn = (objects: Sql): Sql => sql`
  SELECT holding.link AS object, held.value AS link
  FROM ${objects} holding JOIN json_each(${verbatim(linksOfBytes)}(holding.bytes)) held`;
