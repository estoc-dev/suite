import type { Schema } from "@estoc/object";
import type { MembersExpression, RowsExpression } from "@estoc/query";

/** why: asked of the expression and not of the class of the rows, since a statement is written from the expression alone. */
export const givesObjects = (expression: RowsExpression): boolean =>
  expression.of === "rowsWhere" ? givesObjects(expression.rows) : expression.of === "rowsOf";

const schemasReadAmong = (members: MembersExpression): Schema[] =>
  members.of === "blobs" ? [] : schemasOfTablesReadBy(members.rows);

export const schemasOfTablesReadBy = (expression: RowsExpression): Schema[] =>
  expression.of === "rowsOf"
    ? [expression.rowSchema, ...schemasReadAmong(expression.members)]
    : schemasOfTablesReadBy(expression.rows);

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

export function requireColumnsOfRowsIn(expression: RowsExpression): void {
  requireColumnOfEachField(expression.rowSchema);
  if (expression.of !== "rowsOf") requireColumnsOfRowsIn(expression.rows);
  else if (expression.members.of === "linksAt") requireColumnsOfRowsIn(expression.members.rows);
}
