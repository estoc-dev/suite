import type { Schema } from "@estoc/object";
import {
  type MembersExpression,
  type RowsExpression,
  type RowsLeftJoinedWhere,
  type RowsOfEachGroup,
  type RowsOfFunction,
  type RowsOfGroup,
  type RowsOfObjects,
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
    case "rowsAtMost":
    case "rowsLacking":
    case "rowsOfGroup":
    case "rowsOfEachGroup":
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
    case "rowsJoinedAt":
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere": {
      if (expression.of === "rowsJoinedAt" && fieldName === "right" && isMembers(expression.right)) return true;
      const side = rowsLinkedAt(expression, fieldName);
      return side !== undefined && givesObjects(side);
    }
    case "rowsOrderedBy":
    case "rowsOfItemsAt":
      return fieldName !== "row" || givesObjects(expression.rows);
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
    case "rowsOfGroup":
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
    case "rowsOfObjects":
      return rowsReadByMembers(expression.members);
    case "rowsUnion":
      return expression.rows;
    case "rowsJoinedAt": {
      const { left, right } = expression;
      return [left, ...(isMembers(right) ? rowsReadByMembers(right) : [right])];
    }
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
      return [expression.left, expression.right];
    default:
      return [expression.rows];
  }
}

export type GroupRows = RowsOfGroup<RowsExpression>;

/**
 * why: a statement tells the rows of every group at once, each beside the key of its group, so what
 * reads the rows of a group carries that key up to where the rows given of each group are put together.
 */
export function groupsReadBy(expression: RowsExpression | MembersExpression): readonly GroupRows[] {
  if (isMembers(expression)) return rowsReadByMembers(expression).flatMap(groupsReadBy);
  const groups = new Set(rowsReadBy(expression).flatMap(groupsReadBy));
  if (expression.of === "rowsOfGroup") groups.add(expression);
  if (expression.of === "rowsOfEachGroup") groups.delete(expression.group);
  return [...groups];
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
    if (fieldName.startsWith("_"))
      throw new Error(
        `${document.title} has the field ${fieldName}, and tables keep the columns named from an underscore for what they add to a row`,
      );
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

const readsEachOf = (rows: RowsExpression, groups: readonly GroupRows[]): boolean => {
  const groupsRead = groupsReadBy(rows);
  return groups.every((group) => groupsRead.includes(group));
};

/** why: rows that read no group are the same in each, and a statement has them beside the key of none. */
function requireOneGroupingIn(union: RowsUnion<RowsExpression>): void {
  if (!union.rows.every((rows) => readsEachOf(rows, groupsReadBy(union))))
    throw new Error(
      `a union of ${union.rowSchema.document.title} puts rows of a group together with rows that read none of it, which tables do not read`,
    );
}

function requireGroupRead({ group, rows, rowSchema }: RowsOfEachGroup<RowsExpression>): void {
  if (!readsEachOf(rows, [group]))
    throw new Error(
      `rows of ${rowSchema.document.title} are given of each group of ${group.rowSchema.document.title} and read none of it, which tables do not read`,
    );
}

/**
 * why: a row on the left that reads none of a group is the same in each, and a statement has it once
 * beside the key of none. So a statement cannot tell in which groups no row holds the same as it.
 */
function requireGroupsOfRightReadOnLeft({ left, right, rowSchema }: RowsLeftJoinedWhere<RowsExpression>): void {
  if (!readsEachOf(left, groupsReadBy(right)))
    throw new Error(
      `entries of ${rowSchema.document.title} are given of each row on the left, which reads none of a group that the rows on the right are of, and tables do not read those`,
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
    case "rowsLacking":
    case "rowsOfGroup":
    case "rowsOfItemsAt":
      requireFieldRead(expression.rows, expression.field);
      break;
    case "rowsAtMost":
      requireFieldRead(expression.rows, expression.field);
      requireFieldRead(expression.rows, expression.boundField);
      break;
    case "rowsOfEachGroup":
      requireGroupRead(expression);
      requireEachFieldReadOf(expression.rows);
      break;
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
      requireOneGroupingIn(expression);
      for (const rows of expression.rows) requireEachFieldReadOf(rows);
      break;
    case "rowsJoinedAt":
      requireFieldRead(expression.left, expression.field);
      if (isMembers(expression.right)) requireMembersRead(expression.right);
      else requireObjects(expression.right, "rows are joined at a link to");
      break;
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
      if (expression.of === "rowsLeftJoinedWhere") requireGroupsOfRightReadOnLeft(expression);
      for (const [field, rightField] of expression.same) {
        requireFieldRead(expression.left, field);
        requireFieldRead(expression.right, rightField);
      }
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

type RowsOfNoTable = RowsOfFunction<MembersExpression> | RowsOfObjects<MembersExpression>;

export const isOfNoTable = (expression: RowsExpression): expression is RowsOfNoTable =>
  expression.of === "rowsOfFunction" || expression.of === "rowsOfObjects";

/**
 * why: a statement runs no function, and no table is filled of what one gives, nor of the schema
 * that each blob names.
 */
export function refuseRowsOfNoTable(expression: RowsOfNoTable): never {
  const { title } = expression.rowSchema.document;
  if (expression.of === "rowsOfFunction")
    throw new Error(
      `rows of ${title} are given by the function named ${expression.name}, and tables read no rows that a function gives`,
    );
  throw new Error(`rows of ${title} tell the schema that each blob names, and tables read no such rows`);
}

function requireTableOfEachIn(expression: RowsExpression): void {
  if (isOfNoTable(expression)) refuseRowsOfNoTable(expression);
  for (const rows of rowsReadBy(expression)) requireTableOfEachIn(rows);
}

function requireEachGroupAtHand(expression: RowsExpression): void {
  for (const { rowSchema } of groupsReadBy(expression))
    throw new Error(`the rows of a group of ${rowSchema.document.title} are read outside what is given of each group`);
}

/** why: rows that no table holds are looked for in the whole expression first, so they are refused as such wherever they stand. */
export function requireReadOfTables(expression: RowsExpression): void {
  requireTableOfEachIn(expression);
  requireEachGroupAtHand(expression);
  requireStatementOfEach(expression);
}
