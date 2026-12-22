import type { Link } from "@estoc/object";
import {
  type Blobs,
  type CollectionQuery,
  type Grouping,
  isGrouping,
  isRows,
  type MemberFunction,
  type MembersOf,
  membersTold,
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
 * why: a function is run of an object, and the links of an object, the schema it names and the revision of a
 * blob are kept of the blobs a store holds. A row given of others may be of the bytes of one, and nothing
 * tells that a snapshot holds it or its closure.
 */
export function isHeldInBlobs(query: CollectionQuery): boolean {
  if (query.rowsKeptOf !== undefined) return isHeldInBlobs(query.rowsKeptOf.query);
  switch (query.of) {
    case "heldBlobs":
      return true;
    case "membersOf":
      if (readsFieldsBesideLinks(query)) return isHeldInBlobs(query.collection.query);
      return givesBlobsTaken(query.memberFunction);
    case "membersLinkedAt":
      return linksToBlobsAt(query.rows.query, query.field);
    case "rowsOfEachGroup":
      return isHeldInBlobs(query.membersGiven.query);
    case "rowsUnion":
      return query.rows.every((rows) => isHeldInBlobs(rows.query));
    default:
      return false;
  }
}

/**
 * why: a link that rows hold is read as one of a blob where the query tells rows held in blobs there,
 * or where it was read of an object or given by a function. Any other may be the link of a row given of
 * others, whose fields a statement holds beside the links the query tells alone.
 */
function linksToBlobsAt(rows: CollectionQuery, field: string): boolean {
  const collectionLinked = rows.collectionLinkedAt(field);
  if (collectionLinked !== undefined) return isHeldInBlobs(collectionLinked.query);
  if (rows.rowsKeptOf !== undefined) return linksToBlobsAt(rows.rowsKeptOf.query, field);
  switch (rows.of) {
    case "membersOf":
      return !readsFieldsBesideLinks(rows) || linksToBlobsAt(rows.collection.query, field);
    case "membersLinkedAt": {
      const collectionRead = rows.rows.query.collectionLinkedAt(rows.field);
      return collectionRead !== undefined && linksToBlobsAt(collectionRead.query, field);
    }
    case "committedBlobs":
    case "rowsOfFunction":
      return true;
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return field === "right";
    case "rowsTaking": {
      const takenField = rows.taken.find(({ object }) => object.data.rowField === field);
      if (takenField?.of === "field") return linksToBlobsAt(rows.rows.query, takenField.object.data.name);
      if (takenField?.of !== "fieldAt") return false;
      const collectionRead = rows.rows.query.collectionLinkedAt(takenField.object.data.link);
      return collectionRead !== undefined && linksToBlobsAt(collectionRead.query, takenField.object.data.name);
    }
    case "rowsUnion":
      return rows.rows.every((each) => linksToBlobsAt(each.query, field));
    case "rowsUnnestedAt":
      return field === "item" && linksToBlobsAt(rows.rows.query, rows.field);
    case "rowsOfEachGroup":
      return linksToBlobsAt(rows.membersGiven.query, field);
    default:
      return false;
  }
}

export const isGroupAmong = (groupsRead: readonly Grouping[], grouping: Grouping): boolean =>
  groupsRead.some(({ query }) => query.object.link === grouping.query.object.link);

function requireLinksToldAt(rows: Blobs, field: string, reading: string): void {
  if (rows.query.collectionLinkedAt(field) === undefined && !linksToBlobsAt(rows.query, field))
    throw new Error(
      `${reading} what ${membersTold(rows)} link to under ${field}, and nothing tells whether those are blobs or rows given of others, so tables do not read them`,
    );
}

function requireBlobsLinkedAt(rows: Blobs, field: string, reading: string): void {
  requireLinksToldAt(rows, field, reading);
  const collectionLinked = rows.query.collectionLinkedAt(field);
  if (collectionLinked !== undefined && !isHeldInBlobs(collectionLinked.query))
    throw new Error(
      `${reading} the blobs that ${membersTold(rows)} link to under ${field}, which are ${membersTold(collectionLinked)} not told to be blobs held, and tables do not read those`,
    );
}

function requireBlobsAmong(collection: Blobs, reading: string): void {
  const { query } = collection;
  if (isHeldInBlobs(query)) return;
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

/**
 * why: rows of the schema read are the rows read, and rows of another schema are no objects of it, so a row of a
 * schema is read of rows whether or not they are blobs held.
 */
function requireMembersGivenOfBlobs({ collection, memberFunction }: MembersOf, membersGiven: Blobs): void {
  if (memberFunction.of === "rowOfSchema" && isRows(collection)) return;
  requireBlobsAmong(collection, `${membersTold(membersGiven)} are given of`);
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

function requireStatementOf(collection: Blobs): void {
  const { query } = collection;
  switch (query.of) {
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
    case "rowsJoinedAtLinksOf":
      requireBlobsLinkedAt(query.left, query.field, "rows are joined at the links of");
      break;
    case "rowsJoinedAtClosureOf":
      requireBlobsLinkedAt(query.left, query.field, "rows are joined at the closure of");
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
