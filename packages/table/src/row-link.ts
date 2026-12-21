import { Blob, ObjectValue, objectFormat, SchemaObject, type ValueMap } from "@estoc/object";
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
import { columnNameOf, columnOf, fieldNamesOf } from "./columns.ts";
import { valueKeptAs } from "./field-value.ts";

export function dataOf(rowSchema: SchemaObject, keptFields: Record<string, SqliteValue>): ValueMap {
  const members = fieldNamesOf(rowSchema).flatMap((fieldName) => {
    const fieldValue = keptFields[columnNameOf(fieldName)];
    if (fieldValue === undefined || fieldValue === null) return [];
    return [[fieldName, valueKeptAs(rowSchema, fieldName, fieldValue)] as const];
  });
  return Object.fromEntries(members);
}

const linkFunctionName = "link_of_object";

function linkOfObject([schemaBytes, ...fieldValues]: readonly SqliteValue[]): SqliteValue {
  const rowSchema = new SchemaObject(new Blob(readBytes(schemaBytes)));
  const keptFields = Object.fromEntries(
    fieldNamesOf(rowSchema).map((fieldName, at) => [columnNameOf(fieldName), fieldValues[at] ?? null]),
  );
  // why: the link is that of the bytes, which are written of the links kept and read no blob.
  return new Blob(objectFormat.encode(new ObjectValue(rowSchema.link, dataOf(rowSchema, keptFields)))).link;
}

export const defineLinkFunctionOn = (connection: SqliteConnection): void =>
  connection.defineFunctionNamed(linkFunctionName, linkOfObject);

/**
 * why: worked out in the statement, so what compares, joins at or takes the link of a row given of
 * others reads it there, as it does that of an object.
 */
export function sqlLinked(collection: Blobs, rows: Sql): Sql {
  requireRows(collection);
  const { rowSchema } = collection;
  const fields = fieldNamesOf(rowSchema).map((fieldName) => sql`, derived.${columnOf(fieldName)}`);
  return sql`
    SELECT ${verbatim(linkFunctionName)}(${rowSchema.bytes} ${joined(fields, "")}) AS ${columnOf()}, derived.*
    FROM (${rows}) derived`;
}
