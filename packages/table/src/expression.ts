import {
  isWithin,
  type Members,
  type MembersOf,
  membersTold,
  type RowsExpression,
  type RowsLeftJoinedWhere,
  type RowsOfEachGroup,
  type RowsOfGroup,
  type RowsUnion,
} from "@estoc/query";

const titleOf = (members: Members): string => (members.of === "rows" ? members.rowSchema.title : members.of);

/**
 * why: where the expression tells that the members are rows of the schema read, they are the rows read, so their
 * fields are read beside each link. The table of a schema holds the objects of blobs alone.
 */
export const readsFieldsBesideLinks = ({ collection, memberFunction }: MembersOf): boolean =>
  memberFunction.of === "rowOfSchema" && isWithin(collection.members, memberFunction.membersGiven);

/**
 * why: a function is run of a blob, and the links of a blob, its place and the schema it names are kept of the
 * blobs a store holds. A row given of others may be of the bytes of one, and nothing tells that a snapshot holds
 * it and its closure.
 */
function isHeldInBlobs(expression: RowsExpression): boolean {
  if (expression.rowsKeptOf !== undefined) return isHeldInBlobs(expression.rowsKeptOf);
  switch (expression.of) {
    case "heldBlobs":
      return true;
    case "membersOf":
      return isHeldInBlobsGivenOf(expression);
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

function isHeldInBlobsGivenOf(expression: MembersOf): boolean {
  switch (expression.memberFunction.of) {
    case "objectOfBlob":
      return true;
    case "rowOfSchema":
      return !readsFieldsBesideLinks(expression) || isHeldInBlobs(expression.collection);
    case "heldObjectOfObject":
    case "rowsOfNamedFunction":
      return false;
  }
}

function linksToBlobsGivenOf(expression: MembersOf, field: string): boolean {
  switch (expression.memberFunction.of) {
    case "rowOfSchema":
      return !readsFieldsBesideLinks(expression) || linksToBlobsAt(expression.collection, field);
    case "heldObjectOfObject":
    case "rowsOfNamedFunction":
      return true;
    case "objectOfBlob":
      return false;
  }
}

/**
 * why: a link that rows hold is read as one of a blob where the expression tells rows held in blobs there,
 * or where it was read of an object or given by a function. Any other may be the link of a row given of
 * others, whose fields a statement holds beside the links the expression tells alone.
 */
function linksToBlobsAt(rows: RowsExpression, field: string): boolean {
  const rowsLinked = rows.rowsLinkedAt(field);
  if (rowsLinked !== undefined) return isHeldInBlobs(rowsLinked);
  if (rows.rowsKeptOf !== undefined) return linksToBlobsAt(rows.rowsKeptOf, field);
  switch (rows.of) {
    case "membersOf":
      return linksToBlobsGivenOf(rows, field);
    case "linksAt": {
      const rowsRead = rows.rows.rowsLinkedAt(rows.object.data.field);
      return rowsRead !== undefined && linksToBlobsAt(rowsRead, field);
    }
    case "placedBlobs":
      return true;
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return field === "right";
    case "rowsTaking": {
      const takenField = rows.taken.find(({ object }) => object.data.rowField === field);
      if (takenField?.of === "field") return linksToBlobsAt(rows.rows, takenField.object.data.name);
      if (takenField?.of !== "fieldAt") return false;
      const rowsRead = rows.rows.rowsLinkedAt(takenField.object.data.link);
      return rowsRead !== undefined && linksToBlobsAt(rowsRead, takenField.object.data.name);
    }
    case "rowsUnion":
      return rows.rows.every((each) => linksToBlobsAt(each, field));
    case "rowsUnnestedAt":
      return field === "item" && linksToBlobsAt(rows.rows, rows.object.data.field);
    case "rowsOfEachGroup":
      return linksToBlobsAt(rows.rows, field);
    default:
      return false;
  }
}

/**
 * why: a statement tells the rows of every group at once, each beside the key of its group, so what
 * reads the rows of a group carries that key up to where the rows given of each group are put together.
 */
export function groupsReadBy(expression: RowsExpression): readonly RowsOfGroup[] {
  const groups = new Map(expression.rowsRead.flatMap(groupsReadBy).map((group) => [group.object.link, group]));
  if (expression.of === "rowsOfGroup") groups.set(expression.object.link, expression);
  if (expression.of === "rowsOfEachGroup") groups.delete(expression.group.object.link);
  return [...groups.values()];
}

export const isGroupAmong = (groups: readonly RowsOfGroup[], group: RowsOfGroup): boolean =>
  groups.some(({ object }) => object.link === group.object.link);

function requireLinksToldAt(rows: RowsExpression, field: string, reading: string): void {
  if (rows.rowsLinkedAt(field) === undefined && !linksToBlobsAt(rows, field))
    throw new Error(
      `${reading} what ${membersTold(rows.members)} link to under ${field}, and nothing tells whether those are blobs or rows given of others, so tables do not read them`,
    );
}

function requireBlobsLinkedAt(rows: RowsExpression, field: string, reading: string): void {
  requireLinksToldAt(rows, field, reading);
  const rowsLinked = rows.rowsLinkedAt(field);
  if (rowsLinked !== undefined && !isHeldInBlobs(rowsLinked))
    throw new Error(
      `${reading} the blobs that ${membersTold(rows.members)} link to under ${field}, which are ${membersTold(rowsLinked.members)} not told to be blobs held, and tables do not read those`,
    );
}

function requireBlobsAmong(links: RowsExpression, reading: string): void {
  if (isHeldInBlobs(links)) return;
  if (links.of !== "linksAt")
    throw new Error(
      `${reading} ${membersTold(links.members)} that are not told to be blobs held, and tables do not read those`,
    );
  const told = `${reading} what ${membersTold(links.rows.members)} link to under ${links.object.data.field}`;
  throw new Error(
    links.members.of === "rows"
      ? `${told}, which are ${membersTold(links.members)} not told to be blobs held, and tables do not read those`
      : `${told}, and nothing tells whether those are blobs or rows given of others, so tables do not read them`,
  );
}

/**
 * why: a row given of others is an object of its own schema, so it is read as a row of that schema where it is
 * one, and of no other schema, whether or not it is held.
 */
function requireMembersTold({ collection, memberFunction, members }: MembersOf): void {
  if (memberFunction.of === "rowOfSchema" && collection.members.of === "rows") return;
  requireBlobsAmong(collection, `${membersTold(members)} are given of`);
}

const readsEachOf = (rows: RowsExpression, groups: readonly RowsOfGroup[]): boolean => {
  const groupsRead = groupsReadBy(rows);
  return groups.every((group) => isGroupAmong(groupsRead, group));
};

/** why: rows that read no group are the same in each, and a statement has them beside the key of none. */
function requireOneGroupingIn(union: RowsUnion): void {
  if (!union.rows.every((rows) => readsEachOf(rows, groupsReadBy(union))))
    throw new Error(
      `a union of ${titleOf(union.members)} puts rows of a group together with rows that read none of it, which tables do not read`,
    );
}

function requireGroupRead({ group, rows, members }: RowsOfEachGroup): void {
  if (!readsEachOf(rows, [group]))
    throw new Error(
      `${membersTold(members)} are given of each group of ${titleOf(group.members)} and read none of it, which tables do not read`,
    );
}

/**
 * why: a statement tells the rows of a group within a group beside the keys of both, and leaves out the key
 * of the outer one where its groups are put together. Rows that still read the inner group there would be
 * told beside its key alone, which groups within different outer ones hold alike.
 */
function requireNoGroupWithinStillRead({ group, rows, members }: RowsOfEachGroup): void {
  if (groupsReadBy(rows).some((groupRead) => isGroupAmong(groupsReadBy(groupRead.rows), group)))
    throw new Error(
      `${membersTold(members)} are given of each group of ${titleOf(group.members)} and read a group within it of which rows are given elsewhere, which tables do not read`,
    );
}

/**
 * why: a row on the left that reads none of a group is the same in each, and a statement has it once
 * beside the key of none. So a statement cannot tell in which groups no row holds the same as it.
 */
function requireGroupsOfRightReadOnLeft({ left, right, members }: RowsLeftJoinedWhere): void {
  if (!readsEachOf(left, groupsReadBy(right)))
    throw new Error(
      `${membersTold(members)} are given of each row on the left, which reads none of a group that the rows on the right are of, and tables do not read those`,
    );
}

function requireStatementOf(expression: RowsExpression): void {
  switch (expression.of) {
    case "membersOf":
      requireMembersTold(expression);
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

function requireStatementOfEach(expression: RowsExpression): void {
  requireStatementOf(expression);
  for (const rows of expression.rowsRead) requireStatementOfEach(rows);
}

function requireEachGroupAtHand(expression: RowsExpression): void {
  for (const { members } of groupsReadBy(expression))
    throw new Error(`the rows of a group of ${titleOf(members)} are read outside what is given of each group`);
}

export function requireReadOfTables(expression: RowsExpression): void {
  requireEachGroupAtHand(expression);
  requireStatementOfEach(expression);
}
