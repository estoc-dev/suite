import type { Link } from "@estoc/object";
import {
  type Blobs,
  type CollectionQuery,
  type Grouping,
  isGrouping,
  isRows,
  type MembersLinkedAt,
  type MembersOf,
  membersTold,
  type RowsLeftJoinedWhere,
  type RowsOfEachGroup,
  type RowsTaking,
  type RowsUnion,
} from "@estoc/query";
import { isHeld } from "./followed-links.ts";
import { refusalOfInput, tellMembersGiven } from "./members-given.ts";

const titleOf = (collection: Blobs): string =>
  isRows(collection) ? collection.rowSchema.title : membersTold(collection);

export const isGroupAmong = (groupsRead: readonly Grouping[], grouping: Grouping): boolean =>
  groupsRead.some(({ query }) => query.object.link === grouping.query.object.link);

function requireBlobsAmong(collection: Blobs, reading: string): void {
  const { query } = collection;
  if (isHeld(collection)) return;
  if (query.of !== "membersLinkedAt")
    throw new Error(
      `${reading} ${membersTold(collection)} that are not told to be blobs held, and tables do not read those`,
    );
  const told = `${reading} what ${membersTold(query.rows)} link to under ${query.field}`;
  throw new Error(
    isRows(collection)
      ? `${told}, which are ${membersTold(collection)} not told to be blobs held, and tables do not read those`
      : `${told}, and nothing tells whether those are blobs or rows given of others, so tables do not read them`,
  );
}

function requireMembersGivenOfBlobs(query: MembersOf, membersGiven: Blobs): void {
  if (tellMembersGiven(query) !== "untold") return;
  requireBlobsAmong(query.collection, `${membersTold(membersGiven)} are given of`);
}

const readsEachOf = (rows: CollectionQuery, groupings: readonly Grouping[]): boolean =>
  groupings.every((grouping) => isGroupAmong(rows.groupsRead, grouping));

/** why: rows that read no group are the same in each, and a statement has them beside the key of none. */
function requireOneGroupingIn(union: RowsUnion, collection: Blobs): void {
  if (!union.rows.every((rows) => readsEachOf(rows.query, union.groupsRead)))
    throw new Error(
      `a union of ${titleOf(collection)} puts rows of a group together with rows that read none of it, which tables do not read`,
    );
}

function requireGroupRead({ grouping, membersGiven }: RowsOfEachGroup, collection: Blobs): void {
  if (!readsEachOf(membersGiven.query, [grouping]))
    throw new Error(
      `${membersTold(collection)} are given of each group of ${grouping.query.rows.rowSchema.title} and read none of it, which tables do not read`,
    );
}

/**
 * why: a statement tells the rows of a group within a group beside the keys of both, and leaves out the key
 * of the outer one where its groups are put together. Rows that still read the inner group there would be
 * told beside its key alone, which groups within different outer ones hold alike.
 */
function requireNoGroupWithinStillRead({ grouping, membersGiven }: RowsOfEachGroup, collection: Blobs): void {
  if (membersGiven.query.groupsRead.some((groupRead) => isGroupAmong(groupRead.query.groupsRead, grouping)))
    throw new Error(
      `${membersTold(collection)} are given of each group of ${grouping.query.rows.rowSchema.title} and read a group within it of which rows are given elsewhere, which tables do not read`,
    );
}

/**
 * why: a row on the left that reads none of a group is the same in each, and a statement has it once
 * beside the key of none. So a statement cannot tell in which groups no row holds the same as it.
 */
function requireGroupsOfRightReadOnLeft({ left, right }: RowsLeftJoinedWhere, collection: Blobs): void {
  if (!readsEachOf(left.query, right.query.groupsRead))
    throw new Error(
      `${membersTold(collection)} are given of each row on the left, which reads none of a group that the rows on the right are of, and tables do not read those`,
    );
}

/**
 * why: a table holds the fields of the rows linked to beside a link for one step from the rows, while the type of
 * the rows tells what a link leads to however many steps on, so what reads the fields further on is not read.
 */
const refusalOfFieldsBeyond = (reading: string, rows: Blobs, link: string): Error =>
  new Error(
    `${reading} what ${membersTold(rows)} link to under ${link}, whose fields no table holds beside that link, and tables do not read those`,
  );

function requireFieldsBesideLinksTaken({ rows, taken }: RowsTaking, collection: Blobs): void {
  for (const takenField of taken)
    if (takenField.of === "fieldAt" && rows.query.collectionLinkedAt(takenField.object.data.link) === undefined)
      throw refusalOfFieldsBeyond(`${membersTold(collection)} take a field of`, rows, takenField.object.data.link);
}

function requireFieldsBesideLinkRead({ rows, field }: MembersLinkedAt, collection: Blobs): void {
  if (isRows(collection) && rows.query.collectionLinkedAt(field) === undefined)
    throw refusalOfFieldsBeyond(`${membersTold(collection)} are read of`, rows, field);
}

function requireStatementOf(collection: Blobs): void {
  const { query } = collection;
  switch (query.of) {
    case "input":
    case "closureOf":
    case "membersBoundTo":
      throw refusalOfInput();
    case "rowsTaking":
      requireFieldsBesideLinksTaken(query, collection);
      break;
    case "membersLinkedAt":
      requireFieldsBesideLinkRead(query, collection);
      break;
    case "membersOf":
      requireMembersGivenOfBlobs(query, collection);
      break;
    case "rowsOfFunction":
      requireBlobsAmong(query.collection, `${membersTold(collection)} are given of`);
      break;
    case "rowsOfEachGroup":
      requireGroupRead(query, collection);
      requireNoGroupWithinStillRead(query, collection);
      break;
    case "rowsUnion":
      requireOneGroupingIn(query, collection);
      break;
    case "rowsLeftJoinedWhere":
      requireGroupsOfRightReadOnLeft(query, collection);
      break;
  }
}

function requireStatementOfEach(dependency: Blobs | Grouping, checked: Set<Link<unknown>>): void {
  const { object, dependencies } = dependency.query;
  if (checked.has(object.link)) return;
  checked.add(object.link);
  if (!isGrouping(dependency)) requireStatementOf(dependency);
  for (const each of dependencies) requireStatementOfEach(each, checked);
}

function requireEachGroupAtHand({ query }: Blobs): void {
  for (const grouping of query.groupsRead)
    throw new Error(
      `the rows of a group of ${grouping.query.rows.rowSchema.title} are read outside what is given of each group`,
    );
}

export function requireReadOfTables(collection: Blobs): void {
  requireEachGroupAtHand(collection);
  requireStatementOfEach(collection, new Set());
}
