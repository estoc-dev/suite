import type { Schema } from "@estoc/object";
import { type RowsExpression, type RowsUnion, rowsLinkedAt, rowsOnSide } from "@estoc/query";

/** why: asked of the expression and not of the class of the rows, since a statement is written from the expression alone. */
export function givesObjects(expression: RowsExpression): boolean {
  switch (expression.of) {
    case "rowsOf":
      return true;
    case "rowsWhere":
      return givesObjects(expression.rows);
    case "rowsUnion":
      return expression.rows.every(givesObjects);
    default:
      return false;
  }
}

/**
 * why: an entry holds the link of the row on each side, and a statement has the link of an object
 * alone, since it works out no link of a row that is taken of others.
 */
export function holdsColumnOf(expression: RowsExpression, fieldName: string): boolean {
  switch (expression.of) {
    case "rowsJoinedAt":
    case "rowsJoinedWhere": {
      const side = rowsOnSide(expression, fieldName);
      return side !== undefined && givesObjects(side);
    }
    case "rowsWhere":
      return holdsColumnOf(expression.rows, fieldName);
    default:
      return true;
  }
}

function rowsReadBy(expression: RowsExpression): readonly RowsExpression[] {
  switch (expression.of) {
    case "rowsOf":
      return expression.members.of === "linksAt" ? [expression.members.rows] : [];
    case "rowsUnion":
      return expression.rows;
    case "rowsJoinedAt":
    case "rowsJoinedWhere":
      return [expression.left, expression.right];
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

function requireFieldRead(rows: RowsExpression, fieldName: string): void {
  if (!holdsColumnOf(rows, fieldName))
    throw new Error(
      `a row of ${rows.rowSchema.document.title} holds under ${fieldName} the link of a row that is no object, which tables do not read`,
    );
}

/** why: asked apart from the rest, since rows are counted with no field of them read. */
export function requireEachFieldReadOf(rows: RowsExpression): void {
  for (const fieldName of Object.keys(rows.rowSchema.document.fields)) requireFieldRead(rows, fieldName);
}

function requireObjects(rows: RowsExpression, reason: string): void {
  if (!givesObjects(rows))
    throw new Error(`${reason} rows of ${rows.rowSchema.document.title} that are no objects, which tables do not read`);
}

/**
 * why: two objects are one row where their links are the same, and two rows taken of others where
 * their fields are, as a statement has the link of none of those. So a statement cannot tell whether
 * a row taken of others is one with an object.
 */
function requireOneKindIn(union: RowsUnion<RowsExpression>): void {
  if (!givesObjects(union) && union.rows.some(givesObjects))
    throw new Error(
      `a union of ${union.rowSchema.document.title} puts objects together with rows taken of others, which tables do not read`,
    );
}

function requireStatementOf(expression: RowsExpression): void {
  switch (expression.of) {
    case "rowsOf":
      if (expression.members.of === "linksAt") requireFieldRead(expression.members.rows, expression.members.field);
      break;
    case "rowsWhere":
      requireFieldRead(expression.rows, expression.field);
      break;
    case "rowsTaking":
      for (const [, taken] of expression.taken) {
        if (taken.take === "link") requireObjects(expression.rows, "the link is taken of");
        if (taken.take === "field") requireFieldRead(expression.rows, taken.name);
        if (taken.take === "fieldAt") requireFieldRead(rowsLinkedBy(expression.rows, taken.link), taken.name);
      }
      break;
    case "rowsUnion":
      requireOneKindIn(expression);
      for (const rows of expression.rows) requireEachFieldReadOf(rows);
      break;
    case "rowsJoinedAt":
      requireFieldRead(expression.left, expression.field);
      requireObjects(expression.right, "rows are joined at a link to");
      break;
    case "rowsJoinedWhere":
      requireFieldRead(expression.left, expression.field);
      requireFieldRead(expression.right, expression.rightField);
      break;
  }
}

function rowsLinkedBy(rows: RowsExpression, fieldName: string): RowsExpression {
  const rowsLinked = rowsLinkedAt(rows, fieldName);
  if (rowsLinked === undefined)
    throw new Error(`nothing tells which rows a row of ${rows.rowSchema.document.title} links to under ${fieldName}`);
  return rowsLinked;
}

export function requireReadOfTables(expression: RowsExpression): void {
  requireColumnOfEachField(expression.rowSchema);
  requireStatementOf(expression);
  for (const rows of rowsReadBy(expression)) requireReadOfTables(rows);
}
