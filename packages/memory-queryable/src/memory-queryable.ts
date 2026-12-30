import { FunctionTable, type InputReads, type Queryable, type QueryInput } from "@estoc/query";
import type { Store } from "@estoc/store";
import { MemoryReads } from "./memory-reads.ts";

export class MemoryQueryable implements Queryable {
  readonly store: Store;
  readonly #functions: FunctionTable;

  constructor(store: Store, functions: FunctionTable = new FunctionTable([])) {
    this.store = store;
    this.#functions = functions;
  }

  readsOf(input: QueryInput): InputReads {
    return new MemoryReads(input, this.#functions);
  }
}
