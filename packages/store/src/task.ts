import type { Bytes, Link } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { type Batch, closureIn, type RecordBatch } from "./batch.ts";
import { boundSourceOf, type Collection } from "./collection.ts";
import type { Store } from "./store.ts";

export interface Task {
  readonly at: UnixMilliseconds;
  readonly snapshot: Collection;
  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>>;
  write(batch: Batch): Promise<void>;
  record(batch: RecordBatch): Promise<void>;
}

/**
 * must: what is run is given a task and nothing else, and still reads what it holds besides, as what
 * holds a store reads that store; a task is no boundary on what it reads.
 */
export interface Tasks {
  run<T>(content: (task: Task) => Promise<T>): Promise<T>;
}

class StoreTask implements Task {
  readonly at: UnixMilliseconds;
  readonly snapshot: Collection;
  readonly #store: Store;

  constructor(at: UnixMilliseconds, snapshot: Collection, store: Store) {
    this.at = at;
    this.snapshot = snapshot;
    this.#store = store;
  }

  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined> {
    return boundSourceOf(this.snapshot).get(link);
  }

  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>> {
    return closureIn(this, link, "the snapshot of the task");
  }

  write(batch: Batch): Promise<void> {
    return this.#store.write(batch);
  }

  record(batch: RecordBatch): Promise<void> {
    return this.#store.record(batch);
  }
}

class StoreTasks implements Tasks {
  readonly #store: Store;
  readonly #clock: () => UnixMilliseconds;

  constructor(store: Store, clock: () => UnixMilliseconds) {
    this.#store = store;
    this.#clock = clock;
  }

  async run<T>(content: (task: Task) => Promise<T>): Promise<T> {
    /**
     * why: the clock is read once the snapshot is taken. So where each run stamps what it writes with
     * the `at` of its task, and the clock does not go back, nothing in the snapshot is stamped later
     * than `at`.
     */
    const snapshot = await this.#store.snapshot();
    return content(new StoreTask(this.#clock(), snapshot, this.#store));
  }
}

export const Tasks: new (store: Store, clock: () => UnixMilliseconds) => Tasks = StoreTasks;
