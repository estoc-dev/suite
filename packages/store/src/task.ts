import type { Bytes, Link } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { type Batch, closureIn } from "./batch.ts";
import { boundSourceOf, type Collection } from "./collection.ts";
import type { Store } from "./store.ts";

export interface Reading {
  readonly at: UnixMilliseconds;
  readonly snapshot: Collection;
  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>>;
}

export interface Task extends Reading {
  commit(batch: Batch): Promise<void>;
}

/**
 * must: what is run is given a task and nothing else, and still reads what it holds besides, as what
 * holds a store reads that store; a task is no boundary on what it reads.
 */
export interface Tasks {
  reading(): Promise<Reading>;
  run<T>(content: (task: Task) => Promise<T>): Promise<T>;
}

class StoreReading implements Reading {
  readonly at: UnixMilliseconds;
  readonly snapshot: Collection;

  constructor(at: UnixMilliseconds, snapshot: Collection) {
    this.at = at;
    this.snapshot = snapshot;
  }

  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined> {
    return boundSourceOf(this.snapshot).get(link);
  }

  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>> {
    return closureIn(this, link, "the snapshot of the reading");
  }
}

class StoreTask extends StoreReading implements Task {
  readonly #store: Store;

  constructor(at: UnixMilliseconds, snapshot: Collection, store: Store) {
    super(at, snapshot);
    this.#store = store;
  }

  commit(batch: Batch): Promise<void> {
    return this.#store.commit(batch);
  }
}

class StoreTasks implements Tasks {
  readonly #store: Store;
  readonly #clock: () => UnixMilliseconds;

  constructor(store: Store, clock: () => UnixMilliseconds) {
    this.#store = store;
    this.#clock = clock;
  }

  async reading(): Promise<Reading> {
    /**
     * why: the clock is read once the snapshot is taken. So where each run stamps what it writes with
     * the `at` of its task, and the clock does not go back, nothing in the snapshot is stamped later
     * than `at`.
     */
    const snapshot = await this.#store.snapshot();
    return new StoreReading(this.#clock(), snapshot);
  }

  async run<T>(content: (task: Task) => Promise<T>): Promise<T> {
    const { at, snapshot } = await this.reading();
    return content(new StoreTask(at, snapshot, this.#store));
  }
}

export const Tasks: new (store: Store, clock: () => UnixMilliseconds) => Tasks = StoreTasks;
