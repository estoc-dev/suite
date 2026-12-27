import type { Link, SchemaObject } from "@estoc/object";
import {
  committedRoots,
  type Grouping,
  type Input,
  isGrouping,
  isRowQuery,
  membersTold,
  type Query,
  type QueryNode,
  type RowQuery,
  type RowsLeftJoinedWhere,
  type RowsOfEachGroup,
  type RowsTaking,
  type RowsUnion,
  requireEachGroupGiven,
} from "@estoc/query";
import { holdsFields, rowsHeldBesideLinkAt } from "./columns.ts";
import { queryKeptByStore } from "./kept-by-store.ts";

const titleOf = (query: Query): string => (isRowQuery(query) ? query.rowSchema.title : membersTold(query));

export const isGroupAmong = (groupsRead: readonly Grouping[], grouping: Grouping): boolean =>
  groupsRead.some(({ node }) => node.object.link === grouping.node.object.link);

const readsEachOf = (rows: QueryNode, groupings: readonly Grouping[]): boolean =>
  groupings.every((grouping) => isGroupAmong(rows.groupsRead, grouping));

/** why: rows that read no group are the same in each, and a statement has them beside the key of none. */
function requireOneGroupingIn(union: RowsUnion, query: Query): void {
  if (!union.rows.every((rows) => readsEachOf(rows.node, union.groupsRead)))
    throw new Error(
      `a union of ${titleOf(query)} puts rows of a group together with rows that read none of it, which tables do not read`,
    );
}

function requireGroupRead({ grouping, membersGiven }: RowsOfEachGroup, query: Query): void {
  if (!readsEachOf(membersGiven.node, [grouping]))
    throw new Error(
      `${membersTold(query)} are given of each group of ${grouping.node.rows.rowSchema.title} and read none of it, which tables do not read`,
    );
}

/**
 * why: a statement tells the rows of a group within a group beside the keys of both, and leaves out the key
 * of the outer one where its groups are put together. Rows that still read the inner group there would be
 * told beside its key alone, which groups within different outer ones hold alike.
 */
function requireNoGroupWithinStillRead({ grouping, membersGiven }: RowsOfEachGroup, query: Query): void {
  if (membersGiven.node.groupsRead.some((groupRead) => isGroupAmong(groupRead.node.groupsRead, grouping)))
    throw new Error(
      `${membersTold(query)} are given of each group of ${grouping.node.rows.rowSchema.title} and read a group within it of which rows are given elsewhere, which tables do not read`,
    );
}

/**
 * why: a row on the left that reads none of a group is the same in each, and a statement has it once
 * beside the key of none. So a statement cannot tell in which groups no row holds the same as it.
 */
function requireGroupsOfRightReadOnLeft({ left, right }: RowsLeftJoinedWhere, query: Query): void {
  if (!readsEachOf(left.node, right.node.groupsRead))
    throw new Error(
      `${membersTold(query)} are given of each row on the left, which reads none of a group that the rows on the right are of, and tables do not read those`,
    );
}

function requireFieldsBesideLinksTaken({ rows, taken }: RowsTaking, query: Query): void {
  for (const takenField of taken) {
    if (takenField.of !== "fieldAt") continue;
    const { link } = takenField.object.data;
    if (rowsHeldBesideLinkAt(rows.node, link) === undefined)
      throw new Error(
        `${membersTold(query)} take a field of what ${membersTold(rows)} link to under ${link}, whose fields no table holds beside that link, and tables do not read those`,
      );
  }
}

function rowsWhoseFieldsAreReadBy({ node }: Query | Grouping): readonly RowQuery<SchemaObject>[] {
  switch (node.of) {
    case "rowsGroupedBy":
    case "membersLinkedAt":
    case "rowsOrderedBy":
    case "rowsUnnestedAt":
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
      return [node.rows];
    case "rowsTaking":
      return node.taken.some((takenField) => takenField.of !== "link") ? [node.rows] : [];
    case "rowsJoinedAt":
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return [node.left];
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
      return [node.left, node.right];
    default:
      return [];
  }
}

const refusalOfFieldsNotHeld = (rows: RowQuery<SchemaObject>): Error =>
  new Error(
    `${membersTold(rows)} are read of a link that no table holds fields beside, so tables hold them as links alone and read no field of them`,
  );

function requireFieldsHeldOfRowsRead(dependency: Query | Grouping): void {
  for (const rows of rowsWhoseFieldsAreReadBy(dependency)) if (!holdsFields(rows)) throw refusalOfFieldsNotHeld(rows);
}

function requireRootsReadAsInput({ memberType }: Input, query: Query): void {
  if (!committedRoots.node.memberType.fits(memberType))
    throw new Error(
      `the input is read as ${membersTold(query)} of a type that the roots of a store are not told to be of, so tables do not read it`,
    );
}

function requireStatementOf(query: Query): void {
  const { node } = query;
  switch (node.of) {
    case "input":
      requireRootsReadAsInput(node, query);
      break;
    case "rowsTaking":
      requireFieldsBesideLinksTaken(node, query);
      break;
    case "rowsOfEachGroup":
      requireGroupRead(node, query);
      requireNoGroupWithinStillRead(node, query);
      break;
    case "rowsUnion":
      requireOneGroupingIn(node, query);
      break;
    case "rowsLeftJoinedWhere":
      requireGroupsOfRightReadOnLeft(node, query);
      break;
  }
}

function requireStatementOfEach(dependency: Query | Grouping, checked: Set<Link<unknown>>): void {
  const { link } = dependency.node.object;
  if (checked.has(link)) return;
  checked.add(link);
  if (queryKeptByStore(dependency) !== undefined) return;
  requireFieldsHeldOfRowsRead(dependency);
  if (!isGrouping(dependency)) requireStatementOf(dependency);
  for (const each of dependency.node.dependencies) requireStatementOfEach(each, checked);
}

export function requireReadOfTables(query: Query): void {
  requireEachGroupGiven(query);
  requireStatementOfEach(query, new Set());
}
