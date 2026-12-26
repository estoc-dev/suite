import type { SchemaObject } from "@estoc/object";
import { type Blobs, type CollectionQuery, isRows, type Rows } from "@estoc/query";
import { quoted, type Sql, sql } from "@estoc/store/sqlite";

export const fieldNamesOf = ({ fields }: SchemaObject): string[] => Object.keys(fields);

/**
 * why: a statement holds the fields of rows linked to beside a link for one step from rows, while the type of
 * rows tells what a link leads to however many steps on. So rows read of a link that no fields are held beside,
 * and what such rows are kept of or put together into, are held as their links alone.
 */
export function holdsFields(collection: Blobs): collection is Rows<SchemaObject> {
  if (!isRows(collection)) return false;
  const { query } = collection;
  if (query.rowsKeptOf !== undefined) return holdsFields(query.rowsKeptOf);
  switch (query.of) {
    case "membersLinkedAt":
      return rowsHeldBesideLinkAt(query.rows.query, query.field) !== undefined;
    case "rowsUnion":
      return query.rows.every(holdsFields);
    case "rowsOfEachGroup":
      return holdsFields(query.membersGiven);
    default:
      return true;
  }
}

export function rowsHeldBesideLinkAt(rows: CollectionQuery, field: string): Rows<SchemaObject> | undefined {
  const collectionLinked = rows.collectionLinkedAt(field);
  return collectionLinked !== undefined && holdsFields(collectionLinked) ? collectionLinked : undefined;
}

export const rowSchemaOf = (collection: Blobs): SchemaObject | undefined =>
  holdsFields(collection) ? collection.rowSchema : undefined;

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
