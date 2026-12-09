import type { Schema } from "@estoc/object";
import type { RowsExpression } from "@estoc/query";

/** why: asked of the expression and not of the class of the rows, since a statement is written from the expression alone. */
export function givesObjects(expression: RowsExpression): boolean {
  switch (expression.of) {
    case "rowsOf":
      return true;
    case "rowsWhere":
      return givesObjects(expression.rows);
    case "rowsTaking":
      return false;
    case "rowsUnion":
      return expression.rows.every(givesObjects);
  }
}

function rowsReadBy(expression: RowsExpression): readonly RowsExpression[] {
  switch (expression.of) {
    case "rowsOf":
      return expression.members.of === "linksAt" ? [expression.members.rows] : [];
    case "rowsUnion":
      return expression.rows;
    default:
      return [expression.rows];
  }
}

export const schemasOfTablesReadBy = (expression: RowsExpression): Schema[] => [
  ...(expression.of === "rowsOf" ? [expression.rowSchema] : []),
  ...rowsReadBy(expression).flatMap(schemasOfTablesReadBy),
];

// why: SQLite takes two names of columns for one where they differ in the case of ASCII letters alone.
const columnNameOf = (fieldName: string): string => fieldName.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

function requireColumnOfEachField({ document }: Schema): void {
  const fieldNames = new Map<string, string>();
  for (const fieldName of Object.keys(document.fields)) {
    const other = fieldNames.get(columnNameOf(fieldName));
    if (other !== undefined)
      throw new Error(`${document.title} has the fields ${other} and ${fieldName}, which are one column of a table`);
    fieldNames.set(columnNameOf(fieldName), fieldName);
  }
}

/**
 * why: two objects are one row where their links are the same, and two rows taken of others where
 * their fields are, as a statement has the link of none of those. So a statement cannot tell whether
 * a row taken of others is one with an object.
 */
function requireOneKindIn(expression: RowsExpression): void {
  if (expression.of === "rowsUnion" && !givesObjects(expression) && expression.rows.some(givesObjects))
    throw new Error(
      `a union of ${expression.rowSchema.document.title} puts objects together with rows taken of others, which tables do not read`,
    );
}

export function requireReadOfTables(expression: RowsExpression): void {
  requireColumnOfEachField(expression.rowSchema);
  requireOneKindIn(expression);
  for (const rows of rowsReadBy(expression)) requireReadOfTables(rows);
}
