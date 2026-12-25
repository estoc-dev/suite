import type { Link, TaggedObject } from "@estoc/object";
import { isRecord, recordOf } from "@estoc/query";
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
 * - why: recording a statement makes a root of its Record alone, so that whether the statement is a root says
 *   only whether a batch gave it as one.
 * - must: let a store hold a Record only as a root. A root that the store holds is passed without reading what
 *   it is, so a Record that a commit to the store itself brought in under another root can be given as one by
 *   a batch that does not record its statement.
 */
export async function commitTaskBatch({ roots = [], statements = [] }: TaskBatch, store: Store): Promise<number> {
  const records = Array.from(statements, recordOf);
  const recordLinks = new Set<Link<unknown>>(records.map(({ link }) => link));
  const batch = { roots: [...roots, ...records] };
  // why: asked of a snapshot ahead of the commit and not within it. A store deletes no blob, so what the
  // commit finds unheld was unheld at the snapshot, and is read here.
  const snapshot = await store.snapshot();
  for (const root of batch.roots)
    for (const blob of await snapshot.readUnheldBlobs(root))
      if (isRecord(blob) && !recordLinks.has(blob.link))
        throw new RefusedBatch(`${blob.link} is a Record, which a batch does not give`);
  return store.commit(batch);
}
