import type { SchemaObject } from "@estoc/object";
import { isRowQuery, type Query, type QueryNode, type RowQuery } from "@estoc/query";
import { quoted, type Sql, sql } from "@estoc/store/sqlite";

export const fieldNamesOf = ({ fields }: SchemaObject): string[] => Object.keys(fields);

/**
 * why: a statement holds the fields of rows linked to beside a link for one step from rows, while the type of
 * rows tells what a link leads to however many steps on. So rows read of a link that no fields are held beside,
 * and what such rows are kept of or put together into, are held as their links alone.
 */
export function holdsFields(query: Query): query is RowQuery<SchemaObject> {
  if (!isRowQuery(query)) return false;
  const { node } = query;
  if (node.rowsKeptOf !== undefined) return holdsFields(node.rowsKeptOf);
  switch (node.of) {
    case "membersLinkedAt":
      return rowsHeldBesideLinkAt(node.rows.node, node.field) !== undefined;
    case "rowsUnion":
      return node.rows.every(holdsFields);
    case "rowsOfEachGroup":
      return holdsFields(node.membersGiven);
    default:
      return true;
  }
}

export function rowsHeldBesideLinkAt(rows: QueryNode, field: string): RowQuery<SchemaObject> | undefined {
  const collectionLinked = rows.collectionLinkedAt(field);
  return collectionLinked !== undefined && holdsFields(collectionLinked) ? collectionLinked : undefined;
}

export const rowSchemaOf = (query: Query): SchemaObject | undefined =>
  holdsFields(query) ? query.rowSchema : undefined;

export function fieldNamesOfMembers(query: Query): string[] {
  const rowSchema = rowSchemaOf(query);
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

export function columnsBesideLinkAt(rows: QueryNode, field: string): Sql[] {
  const collectionLinked = rows.collectionLinkedAt(field);
  if (collectionLinked === undefined) return [];
  return fieldNamesOfMembers(collectionLinked).map((fieldName) => columnOf(field, fieldName));
}

export const fieldColumnsLinkedAt = (linkName: string, query: Query, row: Sql): Sql[] =>
  fieldNamesOfMembers(query).map((fieldName) => sql`${row}.${columnOf(fieldName)} AS ${columnOf(linkName, fieldName)}`);

/**
 * why: the fields of a row linked to go beside its link, so what takes a field of it, or reads the rows
 * linked to, reads them of the same statement.
 */
export const columnsLinkedAt = (linkName: string, query: Query, row: Sql): Sql[] => [
  sql`${row}.${columnOf()} AS ${columnOf(linkName)}`,
  ...fieldColumnsLinkedAt(linkName, query, row),
];
