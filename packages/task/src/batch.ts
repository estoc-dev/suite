import type { TaggedObject } from "@estoc/object";
import { recordOf } from "@estoc/query";
import type { Batch } from "@estoc/store";

/**
 * must: give as a statement what the program composed itself, and put an object that came from elsewhere
 * inside a statement of its own. Records are not signed, and nothing here checks whose a statement is.
 */
export interface TaskBatch {
  readonly roots?: Iterable<TaggedObject>;
  readonly statements?: Iterable<TaggedObject>;
}

export function joinedBatch(...batches: readonly TaskBatch[]): TaskBatch {
  return {
    roots: batches.flatMap(({ roots = [] }) => [...roots]),
    statements: batches.flatMap(({ statements = [] }) => [...statements]),
  };
}

export function storeBatchOf({ roots = [], statements = [] }: TaskBatch): Batch {
  return { roots: [...roots, ...Array.from(statements, recordOf)] };
}
