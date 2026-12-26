import type { Snapshot, Store } from "@estoc/store";
import type { Blobs } from "./collection.ts";
import { committedRoots } from "./held-collections.ts";
import { requireInputFitting } from "./input.ts";
import { MemberReads } from "./member-reads.ts";
import { FunctionTable } from "./named-function.ts";
import type { Queryable, SnapshotReads } from "./queryable.ts";

/**
 * why: reads a snapshot as the input of each query and keeps nothing between two reads, so what it gives is told
 * of the roots of the snapshot and of the query alone.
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
    const readsOfRootsBoundTo = (collection: Blobs) => {
      requireInputFitting(collection, committedRoots);
      return new MemberReads(snapshot, this.#functions);
    };
    return {
      rowsOf: async (rows) => readsOfRootsBoundTo(rows).rowsOf(rows),
      rowCountOf: async (collection) => readsOfRootsBoundTo(collection).rowCountOf(collection),
    };
  }
}
