import type { Schema } from "@estoc/object";
import {
  type LinksAt,
  type MembersExpression,
  type RowsExpression,
  type RowsLeftJoinedWhere,
  type RowsOfEachGroup,
  type RowsOfFunction,
  type RowsOfGroup,
  type RowsOfObjects,
  type RowsOfSchema,
  type RowsUnion,
  rowsLinkedAt,
} from "@estoc/query";

export const isMembers = (joinedTo: RowsExpression | MembersExpression): joinedTo is MembersExpression =>
  joinedTo.of === "blobs" || joinedTo.of === "linksAt";

/**
 * why: rows of a schema at the links that rows hold are those the expression tells there, where it tells
 * rows of that schema, so their fields are read beside each link. The table of a schema holds the objects
 * of blobs alone.
 */
function rowsBesideLinksOf({ members, rowSchema }: RowsOfSchema<MembersExpression>): RowsExpression | undefined {
  if (members.of !== "linksAt") return undefined;
  const rowsLinked = rowsLinkedAt(members.rows, members.field);
  return rowsLinked?.rowSchema.link === rowSchema.link ? rowsLinked : undefined;
}

export const readsFieldsBesideLinks = (
  expression: RowsOfSchema<MembersExpression>,
): expression is RowsOfSchema<LinksAt<RowsExpression>> => rowsBesideLinksOf(expression) !== undefined;

/** why: asked of the expression and not of the class of the rows, since a statement is written from the expression alone. */
function isHeldInBlobs(expression: RowsExpression): boolean {
  switch (expression.of) {
    case "rowsOf": {
      const rowsRead = rowsBesideLinksOf(expression);
      return rowsRead === undefined || isHeldInBlobs(rowsRead);
    }
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
    case "rowsOfGroup":
    case "rowsOfEachGroup":
      return isHeldInBlobs(expression.rows);
    case "rowsUnion":
      return expression.rows.every(isHeldInBlobs);
    default:
      return false;
  }
}

/**
 * why: a link that rows hold is read as one of a blob where the expression tells rows held in blobs there,
 * or where it was read of an object or given by a function. Any other may be the link of a row given of
 * others, whose fields a statement holds beside the links the expression tells alone.
 */
function linksToBlobsAt(rows: RowsExpression, field: string): boolean {
  const rowsLinked = rowsLinkedAt(rows, field);
  if (rowsLinked !== undefined) return isHeldInBlobs(rowsLinked);
  switch (rows.of) {
    case "rowsOf": {
      const rowsRead = rowsBesideLinksOf(rows);
      return rowsRead === undefined || linksToBlobsAt(rowsRead, field);
    }
    case "rowsOfFunction":
    case "rowsOfObjects":
      return true;
    case "rowsTaking": {
      const taken = rows.taken.find(([rowField]) => rowField === field)?.[1];
      if (taken?.take === "field") return linksToBlobsAt(rows.rows, taken.name);
      if (taken?.take !== "fieldAt") return false;
      const rowsRead = rowsLinkedAt(rows.rows, taken.link);
      return rowsRead !== undefined && linksToBlobsAt(rowsRead, taken.name);
    }
    case "rowsUnion":
      return rows.rows.every((each) => linksToBlobsAt(each, field));
    case "rowsJoinedAt": {
      const { right } = rows;
      if (field !== "right" || !isMembers(right)) return false;
      return right.of === "blobs" || linksToBlobsAt(right.rows, right.field);
    }
    case "rowsOfItemsAt":
      return field === "item" && linksToBlobsAt(rows.rows, rows.field);
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
    case "rowsOfGroup":
    case "rowsOfEachGroup":
      return linksToBlobsAt(rows.rows, field);
    default:
      return false;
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
  ...(expression.of === "rowsOf" && !readsFieldsBesideLinks(expression) ? [expression.rowSchema] : []),
  ...rowsReadBy(expression).flatMap(schemasOfTablesReadBy),
];

export const rowsOfFunctionsReadBy = (expression: RowsExpression): RowsOfFunction<MembersExpression>[] => [
  ...(expression.of === "rowsOfFunction" ? [expression] : []),
  ...rowsReadBy(expression).flatMap(rowsOfFunctionsReadBy),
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

function requireLinksToldAt(rows: RowsExpression, field: string, reading: string): void {
  if (rowsLinkedAt(rows, field) === undefined && !linksToBlobsAt(rows, field))
    throw new Error(
      `${reading} what rows of ${rows.rowSchema.document.title} link to under ${field}, and nothing tells whether those are blobs or rows given of others, so tables do not read them`,
    );
}

/**
 * why: a function is run of a blob, and the links that rows are joined at are kept of the blobs alone, so
 * neither reaches a row given of others, which no blob holds.
 */
function requireBlobsLinkedAt(rows: RowsExpression, field: string, reading: string): void {
  requireLinksToldAt(rows, field, reading);
  const rowsLinked = rowsLinkedAt(rows, field);
  if (rowsLinked !== undefined && !isHeldInBlobs(rowsLinked))
    throw new Error(
      `${reading} the blobs that rows of ${rows.rowSchema.document.title} link to under ${field}, which are rows of ${rowsLinked.rowSchema.document.title} that no blob holds, and tables do not read those`,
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

function requireStatementOf(expression: RowsExpression): void {
  switch (expression.of) {
    case "rowsOf": {
      const { members, rowSchema } = expression;
      if (members.of === "linksAt")
        requireLinksToldAt(members.rows, members.field, `rows of ${rowSchema.document.title} are read of`);
      break;
    }
    case "rowsOfFunction": {
      const { members, rowSchema } = expression;
      if (members.of === "linksAt")
        requireBlobsLinkedAt(members.rows, members.field, `rows of ${rowSchema.document.title} are given of`);
      break;
    }
    case "rowsOfEachGroup":
      requireGroupRead(expression);
      break;
    case "rowsUnion":
      requireOneGroupingIn(expression);
      break;
    case "rowsJoinedAt":
      if (expression.reach !== "itself")
        requireBlobsLinkedAt(expression.left, expression.field, `rows are joined at the ${expression.reach} of`);
      break;
    case "rowsLeftJoinedWhere":
      requireGroupsOfRightReadOnLeft(expression);
      break;
  }
}

function requireStatementOfEach(expression: RowsExpression): void {
  requireColumnOfEachField(expression.rowSchema);
  requireStatementOf(expression);
  for (const rows of rowsReadBy(expression)) requireStatementOfEach(rows);
}

export function refuseRowsOfObjects({ rowSchema }: RowsOfObjects<MembersExpression>): never {
  throw new Error(
    `rows of ${rowSchema.document.title} tell the schema that each blob names, and tables read no such rows`,
  );
}

function requireTableOfEachIn(expression: RowsExpression): void {
  if (expression.of === "rowsOfObjects") refuseRowsOfObjects(expression);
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
