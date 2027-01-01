import type { Closed, Collection } from "@estoc/collection";
import type { Blob } from "@estoc/object";
import type { InputReads, Queryable } from "@estoc/query";
import type { Store } from "@estoc/store";
import { MemoryReads } from "./memory-reads.ts";

export class MemoryQueryable implements Queryable {
  readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  readsOf(input: Closed<Collection<Blob>>): InputReads {
    return new MemoryReads(input);
  }
}
