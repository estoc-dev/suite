import type { Link, SchemaObject } from "@estoc/object";
import { type Blobs, isRows, type Rows } from "@estoc/query";
import type { Sql } from "@estoc/store/sqlite";
import type { ClosedRows } from "./closed-rows.ts";
import { isHeldInBlobs } from "./collection-query.ts";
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
  rows: Blobs,
  closedRowsKeptOf: (collection: Blobs) => ClosedRows | undefined,
): FollowedLinks {
  const rowsReached = new Map<Link<unknown>, Rows<SchemaObject>>();
  const blobsKept = new Map<Link<unknown>, readonly Sql[]>();
  const stepsTaken = new Set<string>();
  const follow = ({ collection, path }: Step) => {
    const { query } = collection;
    const { link } = query.object;
    const step = JSON.stringify([link, ...path]);
    if (stepsTaken.has(step) || isHeldInBlobs(query)) return;
    stepsTaken.add(step);
    const rowsAtEnd = path.length === 0 && isRows(collection) ? collection : undefined;
    if (rowsAtEnd !== undefined && collection !== rows) rowsReached.set(link, rowsAtEnd);
    const closedRowsKept = closedRowsKeptOf(collection);
    if (closedRowsKept !== undefined) blobsKept.set(link, closedRowsKept.blobs);
    else if (rowsAtEnd === undefined) stepsFrom(collection, path).forEach(follow);
    else for (const field of Object.keys(rowsAtEnd.rowSchema.fields)) follow({ collection, path: [field] });
  };
  follow({ collection: rows, path: [] });
  return { rowsReached: [...rowsReached.values()], blobsKept: [...blobsKept.values()].flat() };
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
    case "membersOf":
      if (query.memberFunction.of !== "heldObjectOfObject") return [{ collection: query.collection, path }];
      return field === "object" ? [{ collection: query.collection, path: pathBeyond }] : [];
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
