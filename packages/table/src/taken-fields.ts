import type { Blobs, CollectionQuery, TakenField } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, fieldNamesOfMembers } from "./columns.ts";
import type { Statement } from "./statement.ts";

export function fieldNamesTo(takenField: TakenField): readonly string[] {
  switch (takenField.of) {
    case "link":
      return [];
    case "field":
      return [takenField.object.data.name];
    case "fieldAt":
      return [takenField.object.data.link, takenField.object.data.name];
  }
}

type RowsTaken = Extract<CollectionQuery, { readonly of: "rowsTaking" }>;

function columnsTakenBy(query: RowsTaken, takenField: TakenField): Sql[] {
  const { rowField } = takenField.object.data;
  const fieldNames = fieldNamesTo(takenField);
  const columnTaken = sql`read.${columnOf(...fieldNames)} AS ${columnOf(rowField)}`;
  const collectionLinked = query.collectionLinkedAt(rowField);
  if (collectionLinked === undefined) return [columnTaken];
  return [
    columnTaken,
    ...fieldNamesOfMembers(collectionLinked).map(
      (fieldName) => sql`read.${columnOf(...fieldNames, fieldName)} AS ${columnOf(rowField, fieldName)}`,
    ),
  ];
}

export function sqlRowsTaken(query: RowsTaken, statement: Statement): Sql {
  const columns = [
    ...query.taken.flatMap((takenField) => columnsTakenBy(query, takenField)),
    ...statement.keysOf(query.groupsRead, verbatim("read")),
  ];
  // why: a row is the object its fields are written to, so rows that hold the same under each field are one row.
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(query.rows)} read`;
}

type MembersLinkedAt = Extract<CollectionQuery, { readonly of: "membersLinkedAt" }>;

export function sqlMembersLinkedAt(query: MembersLinkedAt, collection: Blobs, statement: Statement): Sql {
  const { field } = query;
  const columns = [
    sql`read.${columnOf(field)} AS ${columnOf()}`,
    ...fieldNamesOfMembers(collection).map(
      (fieldName) => sql`read.${columnOf(field, fieldName)} AS ${columnOf(fieldName)}`,
    ),
    ...statement.keysOf(query.groupsRead, verbatim("read")),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(query.rows)} read`;
}
