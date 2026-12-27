import type { Link, SchemaObject } from "@estoc/object";
import type { Query, RowQuery } from "@estoc/query";
import type { Sql } from "@estoc/store/sqlite";
import type { ClosedSelection } from "./closed-selection.ts";
import { holdsFields } from "./columns.ts";
import { queryKeptByStore, rowsOfInputHeldAsLinks } from "./kept-by-store.ts";
import { tellMembersGiven } from "./members-given.ts";
import { fieldNamesTo } from "./taken-fields.ts";

export interface FollowedLinks {
  readonly rowsReached: readonly RowQuery<SchemaObject>[];
  readonly blobsKept: readonly Sql[];
}

interface Step {
  readonly query: Query;
  readonly path: readonly string[];
}

/** why: goes a step at a time, so that a query kept with the blobs that close it is met and not passed by. */
export function followLinks(
  start: Query,
  closedSelectionKeptOf: (query: Query) => ClosedSelection | undefined,
): FollowedLinks {
  const rowsReached = new Map<Link<unknown>, RowQuery<SchemaObject>>();
  const blobsKept = new Map<Link<unknown>, readonly Sql[]>();
  const stepsTaken = new Set<string>();
  const follow = (each: Step) => {
    const { query, path } = each;
    const { node } = query;
    const { link } = node.object;
    const step = JSON.stringify([link, ...path]);
    if (stepsTaken.has(step) || isHeld(query)) return;
    stepsTaken.add(step);
    const rowsAtEnd = path.length === 0 && holdsFields(query) ? query : undefined;
    if (rowsAtEnd !== undefined && query !== start) rowsReached.set(link, rowsAtEnd);
    const closedSelectionKept = closedSelectionKeptOf(query);
    if (closedSelectionKept !== undefined) blobsKept.set(link, closedSelectionKept.blobs);
    else if (rowsAtEnd === undefined) stepsFrom(query, path).forEach(follow);
    else for (const field of Object.keys(rowsAtEnd.rowSchema.fields)) follow({ query, path: [field] });
  };
  follow({ query: start, path: [] });
  return { rowsReached: [...rowsReached.values()], blobsKept: [...blobsKept.values()].flat() };
}

/** why: a row that a query makes may be of the bytes of a blob held, and the query does not tell whether it is held. */
function makesRows(query: Query): boolean {
  const keptByStore = queryKeptByStore(query);
  if (keptByStore !== undefined) return keptByStore === "committedBlobs";
  const { node } = query;
  switch (node.of) {
    case "input":
    case "rowsOfFunction":
    case "linkRows":
    case "rowsTaking":
    case "rowsJoinedAt":
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
    case "rowsOrderedBy":
    case "rowsUnnestedAt":
      return true;
    case "membersOf":
      return node.memberFunction.of === "heldObjectOfObject" || node.memberFunction.of === "heldBlobOfBlob";
    case "closureOf":
    case "membersLinkedAt":
    case "rowsUnion":
    case "rowsOfEachGroup":
    case "rowsOfGroup":
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
      return false;
  }
}

/** why: a snapshot holds the closure of each object that it holds, so what one of them links to is held as well. */
export function isHeld(query: Query, path: readonly string[] = []): boolean {
  if (path.length === 0 && makesRows(query)) return false;
  return stepsFrom(query, path).every((each) => isHeld(each.query, each.path));
}

/** why: a path may end short of what is linked to, as rows at the end of one are followed under each field. */
function stepsFrom(start: Query, path: readonly string[]): Step[] {
  if (queryKeptByStore(start) !== undefined) return [];
  const { node } = start;
  const [field, ...pathBeyond] = path;
  const stepsLinkedAt = (linkField: string | undefined): Step[] => {
    const query = linkField === undefined ? undefined : node.collectionLinkedAt(linkField);
    return query === undefined ? [] : [{ query, path: pathBeyond }];
  };
  switch (node.of) {
    case "input": {
      const rows = rowsOfInputHeldAsLinks(start);
      return rows === undefined ? [] : [{ query: rows, path }];
    }
    case "membersOf": {
      const { collection: query, memberFunction } = node;
      // why: a row given of a member links to the member under one field, and under any other into the closure
      // of the member, so there the members are followed whole.
      if (memberFunction.of === "heldObjectOfObject") return [{ query, path: field === "object" ? pathBeyond : [] }];
      if (memberFunction.of === "heldBlobOfBlob") return [{ query, path: field === "blob" ? pathBeyond : [] }];
      return tellMembersGiven(node) === "noRows" ? [] : [{ query, path }];
    }
    case "rowsOfFunction":
      return [{ query: node.collection, path: [] }];
    case "linkRows":
    case "rowsJoinedAt":
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
    case "rowsOrderedBy":
      return stepsLinkedAt(field);
    case "membersLinkedAt":
      return [{ query: node.rows, path: [node.field, ...path] }];
    case "rowsUnion":
      return node.rows.map((query) => ({ query, path }));
    case "rowsOfEachGroup":
      return [{ query: node.membersGiven, path }];
    case "rowsTaking": {
      const takenField = node.taken.find(({ object }) => object.data.rowField === field);
      return takenField === undefined ? [] : [{ query: node.rows, path: [...fieldNamesTo(takenField), ...pathBeyond] }];
    }
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return field === "right" ? [{ query: node.left, path: [node.field] }] : stepsLinkedAt(field);
    case "rowsUnnestedAt":
      return field === "item" ? [{ query: node.rows, path: [node.field, ...pathBeyond] }] : stepsLinkedAt(field);
    case "rowsOfGroup":
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
      return [{ query: node.rows, path }];
    // why: a blob in the closure is reached of a member wherever it is followed from, so the members are followed whole.
    case "closureOf":
      return [{ query: node.collection, path: [] }];
  }
}
