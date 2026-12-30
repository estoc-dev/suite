import type { Query, QueryNode, TakenField } from "@estoc/query";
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

type RowsTaken = Extract<QueryNode, { readonly of: "rowsTaking" }>;

function columnsTakenBy(node: RowsTaken, takenField: TakenField): Sql[] {
  const { rowField } = takenField.object.data;
  const fieldNames = fieldNamesTo(takenField);
  const columnTaken = sql`read.${columnOf(...fieldNames)} AS ${columnOf(rowField)}`;
  const collectionLinked = node.collectionLinkedAt(rowField);
  if (collectionLinked === undefined) return [columnTaken];
  return [
    columnTaken,
    ...fieldNamesOfMembers(collectionLinked).map(
      (fieldName) => sql`read.${columnOf(...fieldNames, fieldName)} AS ${columnOf(rowField, fieldName)}`,
    ),
  ];
}

export function sqlRowsTaken(node: RowsTaken, statement: Statement): Sql {
  const columns = [
    ...node.taken.flatMap((takenField) => columnsTakenBy(node, takenField)),
    ...statement.keysOf(node.groupsRead, verbatim("read")),
  ];
  // why: a row is the object its fields are written to, so rows that hold the same under each field are one row.
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(node.rows)} read`;
}

const columnsOfLinkedAt = (field: string, query: Query): Sql[] => [
  sql`read.${columnOf(field)} AS ${columnOf()}`,
  ...fieldNamesOfMembers(query).map((fieldName) => sql`read.${columnOf(field, fieldName)} AS ${columnOf(fieldName)}`),
];

type MembersLinkedAt = Extract<QueryNode, { readonly of: "membersLinkedAt" }>;

export function sqlMembersLinkedAt(node: MembersLinkedAt, query: Query, statement: Statement): Sql {
  const { field } = node;
  const columns = [...columnsOfLinkedAt(field, query), ...statement.keysOf(node.groupsRead, verbatim("read"))];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(node.rows)} read`;
}

/** must: `rows` selects the fields of what `rowsLinked` gives beside the link of each under `field`. */
export const sqlRowsLinkedAt = (field: string, rowsLinked: Query, rows: Sql): Sql => sql`
  SELECT DISTINCT ${joined(columnsOfLinkedAt(field, rowsLinked), ", ")} FROM (${rows}) read
  WHERE read.${columnOf(field)} IS NOT NULL`;
