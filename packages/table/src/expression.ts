import type { Link, ValueMap } from "@estoc/object";
import {
  type Blobs,
  isRows,
  type MemberFunction,
  type MembersOf,
  membersTold,
  type Rows,
  type RowsExpression,
  type RowsLeftJoinedWhere,
  type RowsOfEachGroup,
  type RowsOfGroup,
  type RowsUnion,
} from "@estoc/query";

const titleOf = (collection: Blobs): string =>
  isRows(collection) ? collection.rowSchema.title : membersTold(collection);

/**
 * why: where the expression tells that the members are rows of the schema read, they are the rows read, so their
 * fields are read beside each link. The table of a function holds what it gives of blobs alone.
 */
export const rowsReadAsGivenBy = ({ collection, memberFunction }: MembersOf): Rows<ValueMap> | undefined =>
  memberFunction.of === "rowOfSchema" &&
  isRows(collection) &&
  collection.rowSchema.link === memberFunction.rowSchema.link
    ? collection
    : undefined;

function givesBlobsTaken({ of }: MemberFunction): boolean {
  switch (of) {
    case "objectOfBlob":
    case "rowOfSchema":
      return true;
    case "heldObjectOfObject":
      return false;
  }
}

/**
 * why: a function is run of an object, and the links of an object, the schema it names and the place of a blob are
 * kept of the blobs a store holds. A row given of others may be of the bytes of one, and nothing tells that a
 * snapshot holds it or its closure.
 */
function isHeldInBlobs({ expression }: Blobs): boolean {
  if (expression.rowsKeptOf !== undefined) return isHeldInBlobs(expression.rowsKeptOf);
  switch (expression.of) {
    case "heldBlobs":
      return true;
    case "membersOf": {
      const rowsRead = rowsReadAsGivenBy(expression);
      if (rowsRead !== undefined) return isHeldInBlobs(rowsRead);
      return givesBlobsTaken(expression.memberFunction);
    }
    case "linksAt":
      return linksToBlobsAt(expression.rows, expression.object.data.field);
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
function linksToBlobsAt({ expression }: Blobs, field: string): boolean {
  const rowsLinked = expression.rowsLinkedAt(field);
  if (rowsLinked !== undefined) return isHeldInBlobs(rowsLinked);
  if (expression.rowsKeptOf !== undefined) return linksToBlobsAt(expression.rowsKeptOf, field);
  switch (expression.of) {
    case "membersOf": {
      const rowsRead = rowsReadAsGivenBy(expression);
      return rowsRead === undefined || linksToBlobsAt(rowsRead, field);
    }
    case "linksAt": {
      const rowsRead = expression.rows.expression.rowsLinkedAt(expression.object.data.field);
      return rowsRead !== undefined && linksToBlobsAt(rowsRead, field);
    }
    case "placedBlobs":
    case "rowsOfFunction":
      return true;
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return field === "right";
    case "rowsTaking": {
      const takenField = expression.taken.find(({ object }) => object.data.rowField === field);
      if (takenField?.of === "field") return linksToBlobsAt(expression.rows, takenField.object.data.name);
      if (takenField?.of !== "fieldAt") return false;
      const rowsRead = expression.rows.expression.rowsLinkedAt(takenField.object.data.link);
      return rowsRead !== undefined && linksToBlobsAt(rowsRead, takenField.object.data.name);
    }
    case "rowsUnion":
      return expression.rows.every((each) => linksToBlobsAt(each, field));
    case "rowsUnnestedAt":
      return field === "item" && linksToBlobsAt(expression.rows, expression.object.data.field);
    case "rowsOfEachGroup":
      return linksToBlobsAt(expression.rows, field);
    default:
      return false;
  }
}

export const isGroupAmong = (groups: readonly RowsOfGroup[], group: RowsOfGroup): boolean =>
  groups.some(({ object }) => object.link === group.object.link);

function requireLinksToldAt(rows: Blobs, field: string, reading: string): void {
  if (rows.expression.rowsLinkedAt(field) === undefined && !linksToBlobsAt(rows, field))
    throw new Error(
      `${reading} what ${membersTold(rows)} link to under ${field}, and nothing tells whether those are blobs or rows given of others, so tables do not read them`,
    );
}

function requireBlobsLinkedAt(rows: Blobs, field: string, reading: string): void {
  requireLinksToldAt(rows, field, reading);
  const rowsLinked = rows.expression.rowsLinkedAt(field);
  if (rowsLinked !== undefined && !isHeldInBlobs(rowsLinked))
    throw new Error(
      `${reading} the blobs that ${membersTold(rows)} link to under ${field}, which are ${membersTold(rowsLinked)} not told to be blobs held, and tables do not read those`,
    );
}

function requireBlobsAmong(collection: Blobs, reading: string): void {
  if (isHeldInBlobs(collection)) return;
  const { expression } = collection;
  if (expression.of !== "linksAt")
    throw new Error(
      `${reading} ${membersTold(collection)} that are not told to be blobs held, and tables do not read those`,
    );
  const told = `${reading} what ${membersTold(expression.rows)} link to under ${expression.object.data.field}`;
  throw new Error(
    isRows(collection)
      ? `${told}, which are ${membersTold(collection)} not told to be blobs held, and tables do not read those`
      : `${told}, and nothing tells whether those are blobs or rows given of others, so tables do not read them`,
  );
}

/**
 * why: rows of the schema read are the rows read, and rows of another schema are no objects of it, so a row of a
 * schema is read of rows whether or not they are blobs held.
 */
function requireMembersGivenOfBlobs({ collection, memberFunction, given }: MembersOf): void {
  if (memberFunction.of === "rowOfSchema" && isRows(collection)) return;
  requireBlobsAmong(collection, `${membersTold(given)} are given of`);
}

const readsEachOf = (rows: Blobs, groups: readonly RowsOfGroup[]): boolean =>
  groups.every((group) => isGroupAmong(rows.expression.groupsRead, group));

/** why: rows that read no group are the same in each, and a statement has them beside the key of none. */
function requireOneGroupingIn(union: RowsUnion): void {
  if (!union.rows.every((rows) => readsEachOf(rows, union.groupsRead)))
    throw new Error(
      `a union of ${titleOf(union.given)} puts rows of a group together with rows that read none of it, which tables do not read`,
    );
}

function requireGroupRead({ group, rows, given }: RowsOfEachGroup): void {
  if (!readsEachOf(rows, [group]))
    throw new Error(
      `${membersTold(given)} are given of each group of ${titleOf(group.given)} and read none of it, which tables do not read`,
    );
}

/**
 * why: a statement tells the rows of a group within a group beside the keys of both, and leaves out the key
 * of the outer one where its groups are put together. Rows that still read the inner group there would be
 * told beside its key alone, which groups within different outer ones hold alike.
 */
function requireNoGroupWithinStillRead({ group, rows, given }: RowsOfEachGroup): void {
  if (rows.expression.groupsRead.some((groupRead) => isGroupAmong(groupRead.rows.expression.groupsRead, group)))
    throw new Error(
      `${membersTold(given)} are given of each group of ${titleOf(group.given)} and read a group within it of which rows are given elsewhere, which tables do not read`,
    );
}

/**
 * why: a row on the left that reads none of a group is the same in each, and a statement has it once
 * beside the key of none. So a statement cannot tell in which groups no row holds the same as it.
 */
function requireGroupsOfRightReadOnLeft({ left, right, given }: RowsLeftJoinedWhere): void {
  if (!readsEachOf(left, right.expression.groupsRead))
    throw new Error(
      `${membersTold(given)} are given of each row on the left, which reads none of a group that the rows on the right are of, and tables do not read those`,
    );
}

function requireStatementOf(expression: RowsExpression): void {
  switch (expression.of) {
    case "membersOf":
      requireMembersGivenOfBlobs(expression);
      break;
    case "rowsOfFunction":
      requireBlobsAmong(expression.collection, `${membersTold(expression.given)} are given of`);
      break;
    case "rowsOfEachGroup":
      requireGroupRead(expression);
      requireNoGroupWithinStillRead(expression);
      break;
    case "rowsUnion":
      requireOneGroupingIn(expression);
      break;
    case "rowsJoinedAtLinksOf":
      requireBlobsLinkedAt(expression.left, expression.object.data.field, "rows are joined at the links of");
      break;
    case "rowsJoinedAtClosureOf":
      requireBlobsLinkedAt(expression.left, expression.object.data.field, "rows are joined at the closure of");
      break;
    case "rowsLeftJoinedWhere":
      requireGroupsOfRightReadOnLeft(expression);
      break;
  }
}

function requireStatementOfEach(expression: RowsExpression, checked: Set<Link<unknown>>): void {
  if (checked.has(expression.object.link)) return;
  checked.add(expression.object.link);
  requireStatementOf(expression);
  for (const rows of expression.rowsRead) requireStatementOfEach(rows.expression, checked);
}

function requireEachGroupAtHand(expression: RowsExpression): void {
  for (const { given } of expression.groupsRead)
    throw new Error(`the rows of a group of ${titleOf(given)} are read outside what is given of each group`);
}

export function requireReadOfTables(expression: RowsExpression): void {
  requireEachGroupAtHand(expression);
  requireStatementOfEach(expression, new Set());
}
