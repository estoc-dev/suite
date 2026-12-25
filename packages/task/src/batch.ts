import type { TaggedObject } from "@estoc/object";
import { isRecord, recordOf } from "@estoc/record";
import { RefusedBatch, type Store } from "@estoc/store";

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

/**
 * why: recording a statement makes a root of its Record alone, so that whether the statement is a root says
 * only whether a batch gave it as one.
 */
export function collectRoots({ roots = [], statements = [] }: TaskBatch): TaggedObject[] {
  const givenRoots = Array.from(roots);
  const record = givenRoots.find(isRecord);
  if (record !== undefined)
    throw new RefusedBatch(`${record.link} is a Record, and a task records a statement by giving the statement`);
  return [...givenRoots, ...Array.from(statements, recordOf)];
}

export async function commitTaskBatch(batch: TaskBatch, store: Store): Promise<number> {
  return store.commit({ roots: collectRoots(batch) });
}
