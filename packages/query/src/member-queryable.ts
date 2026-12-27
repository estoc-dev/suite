import { type Closed, Collection, readClosedCollection } from "@estoc/collection";
import { Closure, type DataObject, encodeObject, Reference } from "@estoc/object";
import type { Snapshot, Store } from "@estoc/store";
import { committedRootSchema } from "./blob-rows.ts";
import { Bound } from "./bound.ts";
import { committedRoots } from "./held-queries.ts";
import { requireInputFitting } from "./input.ts";
import { MemberReads, requireReadOfMembers } from "./member-reads.ts";
import { FunctionTable } from "./named-function.ts";
import type { Queryable, SnapshotReads } from "./queryable.ts";

/**
 * why: a closed collection read of a snapshot, and not the snapshot itself, which gives for a link the blobs that the
 * store holds at its revision. These rows and their schema are made here, and the store may hold none of them.
 */
export async function readCommittedRoots(
  snapshot: Snapshot,
): Promise<Closed<Collection<DataObject<typeof committedRootSchema>>>> {
  const committedRoots: DataObject<typeof committedRootSchema>[] = [];
  for (const { link, revision } of await snapshot.readRoots()) {
    // why: the closure of a root is read of the snapshot before a row is made of it, as the scope of a row gives the
    // schema of the rows as well, and would give it for a link whose blob the store has lost.
    const closure = await Closure.readFrom(await snapshot.readObject(link));
    committedRoots.push(encodeObject(committedRootSchema, { root: Reference.fromBlob(closure.root), revision }));
  }
  return readClosedCollection(new Collection(committedRoots));
}

/**
 * why: reads the roots of a snapshot as the input of each query and keeps nothing between two reads, so what it
 * gives is told of those roots and of the query alone.
 */
export class MemberQueryable implements Queryable {
  readonly store: Store;
  readonly #functions: FunctionTable;

  constructor(store: Store, functions: FunctionTable = new FunctionTable([])) {
    this.store = store;
    this.#functions = functions;
  }

  readsAt(snapshot: Snapshot): SnapshotReads {
    if (!snapshot.isOf(this.store))
      throw new Error("the snapshot is of another store than the one this queryable reads");
    const readsOfRoots = async () => new MemberReads(await readCommittedRoots(snapshot), this.#functions);
    return {
      bind: (query) => {
        requireInputFitting(query, committedRoots);
        requireReadOfMembers(query, this.#functions);
        return new Bound(query, {
          readRoots: async () => (await readsOfRoots()).bind(query).readRoots(),
          readRootCount: async () => (await readsOfRoots()).bind(query).readRootCount(),
        });
      },
    };
  }
}
