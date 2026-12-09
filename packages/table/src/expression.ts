import type { Schema } from "@estoc/object";
import {
  type MembersExpression,
  type RowsExpression,
  type RowsOfFunction,
  type RowsUnion,
  rowsLinkedAt,
} from "@estoc/query";

/** why: asked of the expression and not of the class of the rows, since a statement is written from the expression alone. */
export function givesObjects(expression: RowsExpression): boolean {
  switch (expression.of) {
    case "rowsOf":
      return true;
    case "rowsWhere":
    case "rowsWithin":
      return givesObjects(expression.rows);
    case "rowsUnion":
      return expression.rows.every(givesObjects);
    default:
      return false;
  }
}

export const isMembers = (joinedTo: RowsExpression | MembersExpression): joinedTo is MembersExpression =>
  joinedTo.of === "blobs" || joinedTo.of === "linksAt";

/**
 * why: an entry holds the link of the row on each side, and an ordered row that of the row it is of.
 * A statement has the link of an object alone, since it works out no link of a row that is taken of others.
 */
export function holdsColumnOf(expression: RowsExpression, fieldName: string): boolean {
  switch (expression.of) {
    case "rowsJoinedAt": {
      if (fieldName === "right" && isMembers(expression.right)) return true;
      const side = rowsLinkedAt(expression, fieldName);
      return side !== undefined && givesObjects(side);
    }
    case "rowsOrderedBy":
      return fieldName !== "row" || givesObjects(expression.rows);
    case "rowsWhere":
    case "rowsWithin":
      return holdsColumnOf(expression.rows, fieldName);
    default:
      return true;
  }
}

const rowsReadByMembers = (members: MembersExpression): readonly RowsExpression[] =>
  members.of === "linksAt" ? [members.rows] : [];

function rowsReadBy(expression: RowsExpression): readonly RowsExpression[] {
  switch (expression.of) {
    case "rowsOf":
    case "rowsOfFunction":
      return rowsReadByMembers(expression.members);
    case "rowsUnion":
      return expression.rows;
    case "rowsJoinedAt": {
      const { left, right } = expression;
      return [left, ...(isMembers(right) ? rowsReadByMembers(right) : [right])];
    }
    default:
      return [expression.rows];
  }
}

export const schemasOfTablesReadBy = (expression: RowsExpression): Schema[] => [
  ...(expression.of === "rowsOf" ? [expression.rowSchema] : []),
  ...rowsReadBy(expression).flatMap(schemasOfTablesReadBy),
];

export const readsLinksOfBlobs = (expression: RowsExpression): boolean =>
  (expression.of === "rowsJoinedAt" && expression.reach !== "itself") || rowsReadBy(expression).some(readsLinksOfBlobs);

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

function requireMembersRead(members: MembersExpression): void {
  if (members.of === "linksAt") requireFieldRead(members.rows, members.field);
}

function requireStatementOf(expression: RowsExpression): void {
  switch (expression.of) {
    case "rowsOf":
      requireMembersRead(expression.members);
      break;
    case "rowsWhere":
    case "rowsWithin":
      requireFieldRead(expression.rows, expression.field);
      break;
    // why: rows go by each of their fields, so that no two of them are at one index.
    case "rowsOrderedBy":
      requireEachFieldReadOf(expression.rows);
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
      if (isMembers(expression.right)) requireMembersRead(expression.right);
      else requireObjects(expression.right, "rows are joined at a link to");
      break;
  }
}

function rowsLinkedBy(rows: RowsExpression, fieldName: string): RowsExpression {
  const rowsLinked = rowsLinkedAt(rows, fieldName);
  if (rowsLinked === undefined)
    throw new Error(`nothing tells which rows a row of ${rows.rowSchema.document.title} links to under ${fieldName}`);
  return rowsLinked;
}

function requireStatementOfEach(expression: RowsExpression): void {
  requireColumnOfEachField(expression.rowSchema);
  requireStatementOf(expression);
  for (const rows of rowsReadBy(expression)) requireStatementOfEach(rows);
}

/** why: a statement runs no function, and no table is filled of what one gives. */
export function refuseRowsOfFunction({ rowSchema, name }: RowsOfFunction<unknown>): never {
  throw new Error(
    `rows of ${rowSchema.document.title} are given by the function named ${name}, and tables read no rows that a function gives`,
  );
}

function requireNoRowsOfFunctionIn(expression: RowsExpression): void {
  if (expression.of === "rowsOfFunction") refuseRowsOfFunction(expression);
  for (const rows of rowsReadBy(expression)) requireNoRowsOfFunctionIn(rows);
}

/** why: a function is looked for in the whole expression first, so rows that one gives are refused as such wherever they stand. */
export function requireReadOfTables(expression: RowsExpression): void {
  requireNoRowsOfFunctionIn(expression);
  requireStatementOfEach(expression);
}
