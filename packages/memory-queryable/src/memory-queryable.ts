import type { Closed, Collection } from "@estoc/collection";
import type { Blob } from "@estoc/object";
import { FunctionTable, type InputReads, type Queryable } from "@estoc/query";
import type { Store } from "@estoc/store";
import { MemoryReads } from "./memory-reads.ts";

export class MemoryQueryable implements Queryable {
  readonly store: Store;
  readonly #functions: FunctionTable;

  constructor(store: Store, functions: FunctionTable = new FunctionTable([])) {
    this.store = store;
    this.#functions = functions;
  }

  readsOf(input: Closed<Collection<Blob>>): InputReads {
    return new MemoryReads(input, this.#functions);
  }
}
