import { type RowsExpression, rowsLinkedAt, type TakenField, type TakenValue } from "@estoc/query";
import { joined, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, fieldNamesOf } from "./columns.ts";
import { groupsReadBy } from "./expression.ts";
import type { Statement } from "./statement.ts";

function fieldNamesTo(taken: TakenValue): readonly string[] {
  switch (taken.take) {
    case "link":
      return [];
    case "field":
      return [taken.name];
    case "fieldAt":
      return [taken.link, taken.name];
  }
}

type RowsTaken = Extract<RowsExpression, { readonly of: "rowsTaking" }>;

function columnsTakenBy(expression: RowsTaken, [rowField, taken]: TakenField): Sql[] {
  const fieldNames = fieldNamesTo(taken);
  const columnTaken = sql`read.${columnOf(...fieldNames)} AS ${columnOf(rowField)}`;
  const rowsLinked = rowsLinkedAt(expression, rowField);
  if (rowsLinked === undefined || taken.take === "fieldAt") return [columnTaken];
  return [
    columnTaken,
    ...fieldNamesOf(rowsLinked.rowSchema).map(
      (fieldName) => sql`read.${columnOf(...fieldNames, fieldName)} AS ${columnOf(rowField, fieldName)}`,
    ),
  ];
}

export function sqlRowsTaken(expression: RowsTaken, statement: Statement): Sql {
  const columns = [
    ...expression.taken.flatMap((taken) => columnsTakenBy(expression, taken)),
    ...statement.keysOf(groupsReadBy(expression), verbatim("read")),
  ];
  // why: a row is the object its fields are written to, so rows that hold the same under each field are one row.
  return sql`SELECT DISTINCT ${joined(columns, ", ")} FROM ${statement.nameRows(expression.rows)} read`;
}
