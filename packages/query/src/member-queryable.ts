import { Collection, readClosedCollection } from "@estoc/collection";
import { type DataObject, encodeObject, Reference } from "@estoc/object";
import type { Snapshot, Store } from "@estoc/store";
import { committedRootSchema } from "./blob-rows.ts";
import type { Blobs } from "./collection.ts";
import { committedRoots } from "./held-collections.ts";
import { requireInputFitting } from "./input.ts";
import { MemberReads } from "./member-reads.ts";
import { FunctionTable } from "./named-function.ts";
import type { Queryable, SnapshotReads } from "./queryable.ts";

export async function readCommittedRoots(snapshot: Snapshot): Promise<DataObject<typeof committedRootSchema>[]> {
  const committedRoots: DataObject<typeof committedRootSchema>[] = [];
  for (const { link, revision } of await snapshot.readRoots())
    committedRoots.push(
      encodeObject(committedRootSchema, { root: Reference.fromBlob(await snapshot.readObject(link)), revision }),
    );
  return committedRoots;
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
    const readsOfRootsBoundTo = async (collection: Blobs) => {
      requireInputFitting(collection, committedRoots);
      const input = await readClosedCollection(new Collection(await readCommittedRoots(snapshot)));
      return new MemberReads(input, this.#functions);
    };
    return {
      rowsOf: async (rows) => (await readsOfRootsBoundTo(rows)).rowsOf(rows),
      rowCountOf: async (collection) => (await readsOfRootsBoundTo(collection)).rowCountOf(collection),
    };
  }
}
