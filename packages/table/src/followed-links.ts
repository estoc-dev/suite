import type { Link, SchemaObject } from "@estoc/object";
import { type Blobs, type CollectionQuery, isRows, type Rows } from "@estoc/query";
import type { Sql } from "@estoc/store/sqlite";
import type { ClosedRows } from "./closed-rows.ts";
import { fieldNamesTo } from "./taken-fields.ts";

export interface FollowedLinks {
  readonly rowsReached: readonly Rows<SchemaObject>[];
  readonly blobsKept: readonly Sql[];
}

export interface Step {
  readonly collection: Blobs;
  readonly path: readonly string[];
}

/** why: goes a step at a time, so that a collection kept with the blobs that close it is met and not passed by. */
export function followLinks(
  start: Step,
  closedRowsKeptOf: (collection: Blobs) => ClosedRows | undefined,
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
    const rowsAtEnd = path.length === 0 && isRows(collection) ? collection : undefined;
    if (rowsAtEnd !== undefined && each !== start) rowsReached.set(link, rowsAtEnd);
    const closedRowsKept = closedRowsKeptOf(collection);
    if (closedRowsKept !== undefined) blobsKept.set(link, closedRowsKept.blobs);
    else if (rowsAtEnd === undefined) stepsFrom(collection, path).forEach(follow);
    else for (const field of Object.keys(rowsAtEnd.rowSchema.fields)) follow({ collection, path: [field] });
  };
  follow(start);
  return { rowsReached: [...rowsReached.values()], blobsKept: [...blobsKept.values()].flat() };
}

/** why: a row that a query makes is of no blob that a store was given, though it may be of the bytes of one. */
function makesRows(query: CollectionQuery): boolean {
  switch (query.of) {
    case "committedBlobs":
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
      return query.memberFunction.of === "heldObjectOfObject";
    case "heldBlobs":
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
export function isHeld(collection: Blobs, path: readonly string[] = []): boolean {
  if (path.length === 0 && makesRows(collection.query)) return false;
  return stepsFrom(collection, path).every((each) => isHeld(each.collection, each.path));
}

/** why: a path may end short of what is linked to, as rows at the end of one are followed under each field. */
function stepsFrom({ query }: Blobs, path: readonly string[]): Step[] {
  const [field, ...pathBeyond] = path;
  const stepsLinkedAt = (linkField: string | undefined): Step[] => {
    const collection = linkField === undefined ? undefined : query.collectionLinkedAt(linkField);
    return collection === undefined ? [] : [{ collection, path: pathBeyond }];
  };
  switch (query.of) {
    case "heldBlobs":
    case "committedBlobs":
      return [];
    case "membersOf": {
      const { collection, memberFunction } = query;
      if (memberFunction.of === "heldObjectOfObject")
        return field === "object" ? [{ collection, path: pathBeyond }] : [];
      const isOfNoRows =
        memberFunction.of === "rowOfSchema" &&
        isRows(collection) &&
        collection.rowSchema.link !== memberFunction.rowSchema.link;
      return isOfNoRows ? [] : [{ collection, path }];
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
  }
}
