import type { RowsExpression, TakenField } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, fieldNamesOfMembers } from "./columns.ts";
import type { Statement } from "./statement.ts";

function fieldNamesTo(takenField: TakenField): readonly string[] {
  switch (takenField.of) {
    case "link":
      return [];
    case "field":
      return [takenField.object.data.name];
    case "fieldAt":
      return [takenField.object.data.link, takenField.object.data.name];
  }
}

type RowsTaken = Extract<RowsExpression, { readonly of: "rowsTaking" }>;

function columnsTakenBy(expression: RowsTaken, takenField: TakenField): Sql[] {
  const { rowField } = takenField.object.data;
  const fieldNames = fieldNamesTo(takenField);
  const columnTaken = sql`read.${columnOf(...fieldNames)} AS ${columnOf(rowField)}`;
  const rowsLinked = expression.rowsLinkedAt(rowField);
  if (rowsLinked === undefined) return [columnTaken];
  return [
    columnTaken,
    ...fieldNamesOfMembers(rowsLinked.expression.members).map(
      (fieldName) => sql`read.${columnOf(...fieldNames, fieldName)} AS ${columnOf(rowField, fieldName)}`,
    ),
  ];
}

export function sqlRowsTaken(expression: RowsTaken, statement: Statement): Sql {
  const columns = [
    ...expression.taken.flatMap((takenField) => columnsTakenBy(expression, takenField)),
    ...statement.keysOf(expression.groupsRead, verbatim("read")),
  ];
  // why: a row is the object its fields are written to, so rows that hold the same under each field are one row.
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(expression.rows.expression)} read`;
}

type MembersLinkedAt = Extract<RowsExpression, { readonly of: "membersLinkedAt" }>;

export function sqlMembersLinkedAt(expression: MembersLinkedAt, statement: Statement): Sql {
  const { field } = expression.object.data;
  const columns = [
    sql`read.${columnOf(field)} AS ${columnOf()}`,
    ...fieldNamesOfMembers(expression.members).map(
      (fieldName) => sql`read.${columnOf(field, fieldName)} AS ${columnOf(fieldName)}`,
    ),
    ...statement.keysOf(expression.groupsRead, verbatim("read")),
  ];
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(expression.rows.expression)} read`;
}
