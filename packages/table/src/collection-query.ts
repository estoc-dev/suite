import type { Link, SchemaObject } from "@estoc/object";
import {
  type Blobs,
  type CollectionQuery,
  committedRoots,
  type Grouping,
  type Input,
  isGrouping,
  isRows,
  type MembersOf,
  membersTold,
  type Rows,
  type RowsLeftJoinedWhere,
  type RowsOfEachGroup,
  type RowsTaking,
  type RowsUnion,
  requireEachGroupGiven,
} from "@estoc/query";
import { holdsFields, rowsHeldBesideLinkAt } from "./columns.ts";
import { isHeld } from "./followed-links.ts";
import { collectionKeptByStore } from "./kept-by-store.ts";
import { refusalOfBinding, refusalOfClosure, tellMembersGiven } from "./members-given.ts";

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
    holdsFields(collection)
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

function requireFieldsBesideLinksTaken({ rows, taken }: RowsTaking, collection: Blobs): void {
  for (const takenField of taken) {
    if (takenField.of !== "fieldAt") continue;
    const { link } = takenField.object.data;
    if (rowsHeldBesideLinkAt(rows.query, link) === undefined)
      throw new Error(
        `${membersTold(collection)} take a field of what ${membersTold(rows)} link to under ${link}, whose fields no table holds beside that link, and tables do not read those`,
      );
  }
}

function rowsWhoseFieldsAreReadBy({ query }: Blobs | Grouping): readonly Rows<SchemaObject>[] {
  switch (query.of) {
    case "rowsGroupedBy":
    case "membersLinkedAt":
    case "rowsOrderedBy":
    case "rowsUnnestedAt":
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
      return [query.rows];
    case "rowsTaking":
      return query.taken.some((takenField) => takenField.of !== "link") ? [query.rows] : [];
    case "rowsJoinedAt":
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return [query.left];
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
      return [query.left, query.right];
    default:
      return [];
  }
}

const refusalOfFieldsNotHeld = (rows: Rows<SchemaObject>): Error =>
  new Error(
    `${membersTold(rows)} are read of a link that no table holds fields beside, so tables hold them as links alone and read no field of them`,
  );

function requireFieldsHeldOfRowsRead(dependency: Blobs | Grouping): void {
  for (const rows of rowsWhoseFieldsAreReadBy(dependency)) requireFieldsHeld(rows);
}

export function requireFieldsHeld(rows: Rows<SchemaObject>): void {
  if (!holdsFields(rows)) throw refusalOfFieldsNotHeld(rows);
}

/** why: the input of a table is the roots of its store, so a query that reads its input as other members reads none of them. */
function requireRootsReadAsInput({ memberType }: Input, collection: Blobs): void {
  if (!committedRoots.query.memberType.fits(memberType))
    throw new Error(
      `the input is read as ${membersTold(collection)}, which the roots of a store are not, so tables do not read it`,
    );
}

function requireStatementOf(collection: Blobs): void {
  const { query } = collection;
  switch (query.of) {
    case "input":
      requireRootsReadAsInput(query, collection);
      break;
    case "closureOf":
      throw refusalOfClosure();
    case "membersBoundTo":
      throw refusalOfBinding();
    case "rowsTaking":
      requireFieldsBesideLinksTaken(query, collection);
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
  const { link } = dependency.query.object;
  if (checked.has(link)) return;
  checked.add(link);
  if (collectionKeptByStore(dependency) !== undefined) return;
  requireFieldsHeldOfRowsRead(dependency);
  if (!isGrouping(dependency)) requireStatementOf(dependency);
  for (const each of dependency.query.dependencies) requireStatementOfEach(each, checked);
}

export function requireReadOfTables(collection: Blobs): void {
  requireEachGroupGiven(collection);
  requireStatementOfEach(collection, new Set());
}
