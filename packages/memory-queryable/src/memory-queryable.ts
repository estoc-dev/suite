import { type Closed, Collection } from "@estoc/collection";
import type { Blob } from "@estoc/object";
import { Bound, FunctionTable, type InputReads, type Queryable, requireInputFitting, roots } from "@estoc/query";
import type { Snapshot, Store } from "@estoc/store";
import { MemoryReads } from "./memory-reads.ts";

export class MemoryQueryable implements Queryable {
  readonly store: Store;
  readonly #functions: FunctionTable;

  constructor(store: Store, functions: FunctionTable = new FunctionTable([])) {
    this.store = store;
    this.#functions = functions;
  }

  readsAt(snapshot: Snapshot): InputReads {
    if (!snapshot.isOf(this.store))
      throw new Error("the snapshot is of another store than the one this queryable reads");
    const reads = this.readsOf(
      new Bound(roots, {
        readRoots: async () =>
          new Collection(await Array.fromAsync(await snapshot.readRoots(), (link) => snapshot.readObject(link))),
        readRootCount: async () => (await snapshot.readRoots()).length,
      }),
    );
    return {
      bind: (query) => {
        requireInputFitting(query, roots);
        return reads.bind(query);
      },
    };
  }

  readsOf(input: Closed<Collection<Blob>>): InputReads {
    return new MemoryReads(input, this.#functions);
  }
}
