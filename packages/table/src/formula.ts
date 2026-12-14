import type { Link } from "@estoc/object";
import {
  type Blobs,
  type Grouping,
  isGrouping,
  isRows,
  type MemberFunction,
  type MembersOf,
  membersTold,
  type RowsExpression,
  type RowsLeftJoinedWhere,
  type RowsOfEachGroup,
  type RowsUnion,
} from "@estoc/query";

const titleOf = (collection: Blobs): string =>
  isRows(collection) ? collection.rowSchema.title : membersTold(collection);

/**
 * why: where the members are rows of the schema read, they are the rows read, so their fields are read beside
 * each link. The table of a function holds what it gives of blobs alone.
 */
export const readsFieldsBesideLinks = ({ collection, memberFunction }: MembersOf): boolean =>
  memberFunction.of === "rowOfSchema" &&
  isRows(collection) &&
  collection.rowSchema.link === memberFunction.rowSchema.link;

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
function isHeldInBlobs(formula: RowsExpression): boolean {
  if (formula.rowsKeptOf !== undefined) return isHeldInBlobs(formula.rowsKeptOf.formula);
  switch (formula.of) {
    case "heldBlobs":
      return true;
    case "membersOf":
      if (readsFieldsBesideLinks(formula)) return isHeldInBlobs(formula.collection.formula);
      return givesBlobsTaken(formula.memberFunction);
    case "membersLinkedAt":
      return linksToBlobsAt(formula.rows.formula, formula.field);
    case "rowsOfEachGroup":
      return isHeldInBlobs(formula.given.formula);
    case "rowsUnion":
      return formula.rows.every((rows) => isHeldInBlobs(rows.formula));
    default:
      return false;
  }
}

/**
 * why: a link that rows hold is read as one of a blob where the formula tells rows held in blobs there,
 * or where it was read of an object or given by a function. Any other may be the link of a row given of
 * others, whose fields a statement holds beside the links the formula tells alone.
 */
function linksToBlobsAt(rows: RowsExpression, field: string): boolean {
  const rowsLinked = rows.rowsLinkedAt(field);
  if (rowsLinked !== undefined) return isHeldInBlobs(rowsLinked.formula);
  if (rows.rowsKeptOf !== undefined) return linksToBlobsAt(rows.rowsKeptOf.formula, field);
  switch (rows.of) {
    case "membersOf":
      return !readsFieldsBesideLinks(rows) || linksToBlobsAt(rows.collection.formula, field);
    case "membersLinkedAt": {
      const rowsRead = rows.rows.formula.rowsLinkedAt(rows.field);
      return rowsRead !== undefined && linksToBlobsAt(rowsRead.formula, field);
    }
    case "placedBlobs":
    case "rowsOfFunction":
      return true;
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return field === "right";
    case "rowsTaking": {
      const takenField = rows.taken.find(({ object }) => object.data.rowField === field);
      if (takenField?.of === "field") return linksToBlobsAt(rows.rows.formula, takenField.object.data.name);
      if (takenField?.of !== "fieldAt") return false;
      const rowsRead = rows.rows.formula.rowsLinkedAt(takenField.object.data.link);
      return rowsRead !== undefined && linksToBlobsAt(rowsRead.formula, takenField.object.data.name);
    }
    case "rowsUnion":
      return rows.rows.every((each) => linksToBlobsAt(each.formula, field));
    case "rowsUnnestedAt":
      return field === "item" && linksToBlobsAt(rows.rows.formula, rows.field);
    case "rowsOfEachGroup":
      return linksToBlobsAt(rows.given.formula, field);
    default:
      return false;
  }
}

export const isGroupAmong = (groupsRead: readonly Grouping[], grouping: Grouping): boolean =>
  groupsRead.some(({ formula }) => formula.object.link === grouping.formula.object.link);

function requireLinksToldAt(rows: Blobs, field: string, reading: string): void {
  if (rows.formula.rowsLinkedAt(field) === undefined && !linksToBlobsAt(rows.formula, field))
    throw new Error(
      `${reading} what ${membersTold(rows)} link to under ${field}, and nothing tells whether those are blobs or rows given of others, so tables do not read them`,
    );
}

function requireBlobsLinkedAt(rows: Blobs, field: string, reading: string): void {
  requireLinksToldAt(rows, field, reading);
  const rowsLinked = rows.formula.rowsLinkedAt(field);
  if (rowsLinked !== undefined && !isHeldInBlobs(rowsLinked.formula))
    throw new Error(
      `${reading} the blobs that ${membersTold(rows)} link to under ${field}, which are ${membersTold(rowsLinked)} not told to be blobs held, and tables do not read those`,
    );
}

function requireBlobsAmong(collection: Blobs, reading: string): void {
  const { formula } = collection;
  if (isHeldInBlobs(formula)) return;
  if (formula.of !== "membersLinkedAt")
    throw new Error(
      `${reading} ${membersTold(collection)} that are not told to be blobs held, and tables do not read those`,
    );
  const told = `${reading} what ${membersTold(formula.rows)} link to under ${formula.field}`;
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
function requireMembersGivenOfBlobs({ collection, memberFunction }: MembersOf, membersGiven: Blobs): void {
  if (memberFunction.of === "rowOfSchema" && isRows(collection)) return;
  requireBlobsAmong(collection, `${membersTold(membersGiven)} are given of`);
}

const readsEachOf = (rows: RowsExpression, groupings: readonly Grouping[]): boolean =>
  groupings.every((grouping) => isGroupAmong(rows.groupsRead, grouping));

/** why: rows that read no group are the same in each, and a statement has them beside the key of none. */
function requireOneGroupingIn(union: RowsUnion, collection: Blobs): void {
  if (!union.rows.every((rows) => readsEachOf(rows.formula, union.groupsRead)))
    throw new Error(
      `a union of ${titleOf(collection)} puts rows of a group together with rows that read none of it, which tables do not read`,
    );
}

function requireGroupRead({ grouping, given }: RowsOfEachGroup, collection: Blobs): void {
  if (!readsEachOf(given.formula, [grouping]))
    throw new Error(
      `${membersTold(collection)} are given of each group of ${grouping.formula.rows.rowSchema.title} and read none of it, which tables do not read`,
    );
}

/**
 * why: a statement tells the rows of a group within a group beside the keys of both, and leaves out the key
 * of the outer one where its groups are put together. Rows that still read the inner group there would be
 * told beside its key alone, which groups within different outer ones hold alike.
 */
function requireNoGroupWithinStillRead({ grouping, given }: RowsOfEachGroup, collection: Blobs): void {
  if (given.formula.groupsRead.some((groupRead) => isGroupAmong(groupRead.formula.groupsRead, grouping)))
    throw new Error(
      `${membersTold(collection)} are given of each group of ${grouping.formula.rows.rowSchema.title} and read a group within it of which rows are given elsewhere, which tables do not read`,
    );
}

/**
 * why: a row on the left that reads none of a group is the same in each, and a statement has it once
 * beside the key of none. So a statement cannot tell in which groups no row holds the same as it.
 */
function requireGroupsOfRightReadOnLeft({ left, right }: RowsLeftJoinedWhere, collection: Blobs): void {
  if (!readsEachOf(left.formula, right.formula.groupsRead))
    throw new Error(
      `${membersTold(collection)} are given of each row on the left, which reads none of a group that the rows on the right are of, and tables do not read those`,
    );
}

function requireStatementOf(collection: Blobs): void {
  const { formula } = collection;
  switch (formula.of) {
    case "membersOf":
      requireMembersGivenOfBlobs(formula, collection);
      break;
    case "rowsOfFunction":
      requireBlobsAmong(formula.collection, `${membersTold(collection)} are given of`);
      break;
    case "rowsOfEachGroup":
      requireGroupRead(formula, collection);
      requireNoGroupWithinStillRead(formula, collection);
      break;
    case "rowsUnion":
      requireOneGroupingIn(formula, collection);
      break;
    case "rowsJoinedAtLinksOf":
      requireBlobsLinkedAt(formula.left, formula.field, "rows are joined at the links of");
      break;
    case "rowsJoinedAtClosureOf":
      requireBlobsLinkedAt(formula.left, formula.field, "rows are joined at the closure of");
      break;
    case "rowsLeftJoinedWhere":
      requireGroupsOfRightReadOnLeft(formula, collection);
      break;
  }
}

function requireStatementOfEach(dependency: Blobs | Grouping, checked: Set<Link<unknown>>): void {
  const { object, dependencies } = dependency.formula;
  if (checked.has(object.link)) return;
  checked.add(object.link);
  if (!isGrouping(dependency)) requireStatementOf(dependency);
  for (const each of dependencies) requireStatementOfEach(each, checked);
}

function requireEachGroupAtHand({ formula }: Blobs): void {
  for (const grouping of formula.groupsRead)
    throw new Error(
      `the rows of a group of ${grouping.formula.rows.rowSchema.title} are read outside what is given of each group`,
    );
}

export function requireReadOfTables(collection: Blobs): void {
  requireEachGroupAtHand(collection);
  requireStatementOfEach(collection, new Set());
}
