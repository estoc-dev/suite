import type { Link, SchemaObject } from "@estoc/object";
import type { Blobs, Rows } from "@estoc/query";
import type { Sql } from "@estoc/store/sqlite";
import type { ClosedCollection } from "./closed-collection.ts";
import { holdsFields } from "./columns.ts";
import { collectionKeptByStore, rowsOfInputHeldAsLinks } from "./kept-by-store.ts";
import { refusalOfBinding, tellMembersGiven } from "./members-given.ts";
import { fieldNamesTo } from "./taken-fields.ts";

export interface FollowedLinks {
  readonly rowsReached: readonly Rows<SchemaObject>[];
  readonly blobsKept: readonly Sql[];
}

interface Step {
  readonly collection: Blobs;
  readonly path: readonly string[];
}

/** why: goes a step at a time, so that a collection kept with the blobs that close it is met and not passed by. */
export function followLinks(
  start: Blobs,
  closedCollectionKeptOf: (collection: Blobs) => ClosedCollection | undefined,
): FollowedLinks {
  const rowsReached = new Map<Link<unknown>, Rows<SchemaObject>>();
  const blobsKept = new Map<Link<unknown>, readonly Sql[]>();
  const stepsTaken = new Set<string>();
  const follow = (each: Step) => {
    const { collection, path } = each;
    const { query } = collection;
    const { link } = query.object;
    const step = JSON.stringify([link, ...path]);
    if (stepsTaken.has(step) || isHeld(collection)) return;
    stepsTaken.add(step);
    const rowsAtEnd = path.length === 0 && holdsFields(collection) ? collection : undefined;
    if (rowsAtEnd !== undefined && collection !== start) rowsReached.set(link, rowsAtEnd);
    const closedCollectionKept = closedCollectionKeptOf(collection);
    if (closedCollectionKept !== undefined) blobsKept.set(link, closedCollectionKept.blobs);
    else if (rowsAtEnd === undefined) stepsFrom(collection, path).forEach(follow);
    else for (const field of Object.keys(rowsAtEnd.rowSchema.fields)) follow({ collection, path: [field] });
  };
  follow({ collection: start, path: [] });
  return { rowsReached: [...rowsReached.values()], blobsKept: [...blobsKept.values()].flat() };
}

/** why: a row that a query makes may be of the bytes of a blob held, and the query does not tell whether it is held. */
function makesRows(collection: Blobs): boolean {
  const keptByStore = collectionKeptByStore(collection);
  if (keptByStore !== undefined) return keptByStore === "committedBlobs";
  const { query } = collection;
  switch (query.of) {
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
      return query.memberFunction.of === "heldObjectOfObject" || query.memberFunction.of === "heldBlobOfBlob";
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
    case "membersBoundTo":
      throw refusalOfBinding();
  }
}

/** why: a snapshot holds the closure of each object that it holds, so what one of them links to is held as well. */
export function isHeld(collection: Blobs, path: readonly string[] = []): boolean {
  if (path.length === 0 && makesRows(collection)) return false;
  return stepsFrom(collection, path).every((each) => isHeld(each.collection, each.path));
}

/** why: a path may end short of what is linked to, as rows at the end of one are followed under each field. */
function stepsFrom(start: Blobs, path: readonly string[]): Step[] {
  if (collectionKeptByStore(start) !== undefined) return [];
  const { query } = start;
  const [field, ...pathBeyond] = path;
  const stepsLinkedAt = (linkField: string | undefined): Step[] => {
    const collection = linkField === undefined ? undefined : query.collectionLinkedAt(linkField);
    return collection === undefined ? [] : [{ collection, path: pathBeyond }];
  };
  switch (query.of) {
    case "input": {
      const rows = rowsOfInputHeldAsLinks(start);
      return rows === undefined ? [] : [{ collection: rows, path }];
    }
    case "membersOf": {
      const { collection, memberFunction } = query;
      // why: a row given of a member links to the member under one field, and under any other into the closure
      // of the member, so there the members are followed whole.
      if (memberFunction.of === "heldObjectOfObject")
        return [{ collection, path: field === "object" ? pathBeyond : [] }];
      if (memberFunction.of === "heldBlobOfBlob") return [{ collection, path: field === "blob" ? pathBeyond : [] }];
      return tellMembersGiven(query) === "noRows" ? [] : [{ collection, path }];
    }
    case "rowsOfFunction":
      return [{ collection: query.collection, path: [] }];
    case "linkRows":
    case "rowsJoinedAt":
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
    case "rowsOrderedBy":
      return stepsLinkedAt(field);
    case "membersLinkedAt":
      return [{ collection: query.rows, path: [query.field, ...path] }];
    case "rowsUnion":
      return query.rows.map((collection) => ({ collection, path }));
    case "rowsOfEachGroup":
      return [{ collection: query.membersGiven, path }];
    case "rowsTaking": {
      const takenField = query.taken.find(({ object }) => object.data.rowField === field);
      return takenField === undefined
        ? []
        : [{ collection: query.rows, path: [...fieldNamesTo(takenField), ...pathBeyond] }];
    }
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return field === "right" ? [{ collection: query.left, path: [query.field] }] : stepsLinkedAt(field);
    case "rowsUnnestedAt":
      return field === "item" ? [{ collection: query.rows, path: [query.field, ...pathBeyond] }] : stepsLinkedAt(field);
    case "rowsOfGroup":
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
      return [{ collection: query.rows, path }];
    // why: a blob in the closure is reached of a member wherever it is followed from, so the members are followed whole.
    case "closureOf":
      return [{ collection: query.collection, path: [] }];
    case "membersBoundTo":
      throw refusalOfBinding();
  }
}
