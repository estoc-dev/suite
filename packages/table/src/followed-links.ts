import type { Link, SchemaObject } from "@estoc/object";
import { isRowQuery, type Query, type RowQuery } from "@estoc/query";
import type { Sql } from "@estoc/store/sqlite";
import type { ClosedSelection } from "./closed-selection.ts";
import { holdsFields } from "./columns.ts";
import { tellMembersGiven } from "./members-given.ts";
import type { StatementInput } from "./statement-input.ts";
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
  input: StatementInput,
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
    if (stepsTaken.has(step) || isHeld(query, input)) return;
    stepsTaken.add(step);
    const rowsAtEnd = path.length === 0 && holdsFields(query) ? query : undefined;
    if (rowsAtEnd !== undefined && query !== start) rowsReached.set(link, rowsAtEnd);
    const closedSelectionKept = closedSelectionKeptOf(query);
    if (closedSelectionKept !== undefined) blobsKept.set(link, closedSelectionKept.blobs);
    else if (rowsAtEnd === undefined) stepsFrom(query, input, path).forEach(follow);
    else for (const field of Object.keys(rowsAtEnd.rowSchema.fields)) follow({ query, path: [field] });
  };
  follow({ query: start, path: [] });
  return { rowsReached: [...rowsReached.values()], blobsKept: [...blobsKept.values()].flat() };
}

/** why: a row that a query makes may be of the bytes of a blob held, and the query does not tell whether it is held. */
function makesRows(query: Query, input: StatementInput): boolean {
  const membersKept = input.membersKeptOf(query);
  if (membersKept !== undefined) return !membersKept.areHeld;
  const { node } = query;
  switch (node.of) {
    case "input":
      return input.rowsMade !== undefined;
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

/** why: an input holds the closure of each object that it holds, so what one of them links to is held as well. */
export function isHeld(query: Query, input: StatementInput, path: readonly string[] = []): boolean {
  if (path.length === 0 && makesRows(query, input)) return false;
  return stepsFrom(query, input, path).every((each) => isHeld(each.query, input, each.path));
}

/** why: a path may end short of what is linked to, as rows at the end of one are followed under each field. */
function stepsFrom(start: Query, input: StatementInput, path: readonly string[]): Step[] {
  if (input.membersKeptOf(start) !== undefined) return [];
  const { node } = start;
  const [field, ...pathBeyond] = path;
  const stepsLinkedAt = (linkField: string | undefined): Step[] => {
    const query = linkField === undefined ? undefined : node.collectionLinkedAt(linkField);
    return query === undefined ? [] : [{ query, path: pathBeyond }];
  };
  switch (node.of) {
    // why: where the input is read as blobs or as objects its rows are held as their links alone, and the rows
    // made of it are what gives the object of each link.
    case "input":
      return input.rowsMade === undefined || isRowQuery(start) ? [] : [{ query: input.rowsMade, path }];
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
