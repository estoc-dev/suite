import type { SchemaObject } from "@estoc/object";
import { type Blobs, type CollectionQuery, isRows } from "@estoc/query";
import { quoted, type Sql, sql } from "@estoc/store/sqlite";

export const fieldNamesOf = ({ fields }: SchemaObject): string[] => Object.keys(fields);

export const rowSchemaOf = (collection: Blobs): SchemaObject | undefined =>
  isRows(collection) ? collection.rowSchema : undefined;

export function fieldNamesOfMembers(collection: Blobs): string[] {
  const rowSchema = rowSchemaOf(collection);
  return rowSchema === undefined ? [] : fieldNamesOf(rowSchema);
}

/**
 * - why: named by the array of the fields that lead from the row to the value, an empty one for the link of
 *   the row, and what a table adds to a row is named by no array. So a field may have any name.
 * - why: letters of upper case are escaped, since SQLite takes two names of columns for one where they differ
 *   in the case of ASCII letters alone.
 */
export const columnNameOf = (...fieldNames: readonly string[]): string =>
  JSON.stringify(fieldNames).replace(/[A-Z]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, "0")}`);

export const columnOf = (...fieldNames: readonly string[]): Sql => quoted(columnNameOf(...fieldNames));

export function columnsBesideLinkAt(rows: CollectionQuery, field: string): Sql[] {
  const collectionLinked = rows.collectionLinkedAt(field);
  if (collectionLinked === undefined) return [];
  return fieldNamesOfMembers(collectionLinked).map((fieldName) => columnOf(field, fieldName));
}

/**
 * why: the fields of a row linked to go beside its link, so what takes a field of it, or reads the rows
 * linked to, reads them of the same statement.
 */
export const columnsLinkedAt = (linkName: string, collection: Blobs, row: Sql): Sql[] => [
  sql`${row}.${columnOf()} AS ${columnOf(linkName)}`,
  ...fieldNamesOfMembers(collection).map(
    (fieldName) => sql`${row}.${columnOf(fieldName)} AS ${columnOf(linkName, fieldName)}`,
  ),
];
