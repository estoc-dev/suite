import type { Bytes, Link, ValueMap } from "@estoc/object";
import { type Batch, closureIn, type RecordBatch } from "./batch.ts";
import { boundSourceOf, type Collection } from "./collection.ts";
import type { Store } from "./store.ts";
import type { View } from "./view.ts";

/**
 * One reading of what changes while a program runs: the time, and the blobs a store holds.
 *
 * - What a task reads is of the blobs the store held when the task began, however long the task
 *   takes: the rows of `snapshot` and of each view that `view` reads, and the blobs that `get` and
 *   `closure` give, which give none that the store came to hold since.
 * - `write` and `record` put blobs in the store, and those the store did not hold before are no part
 *   of `snapshot`. So a task reads none of the blobs it added to the store, which it has in hand,
 *   and it takes a later task to read them of the store.
 * - `at` is in milliseconds since the Unix epoch.
 */
export interface Task {
  readonly at: number;
  readonly snapshot: Collection;
  view<F extends ValueMap, V>(view: View<F, V>): Promise<Awaited<V>>;
  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>>;
  write(batch: Batch): Promise<void>;
  record(batch: RecordBatch): Promise<void>;
}

/**
 * - Each run is a task of its own, a run inside another included.
 * - What is run is given a task and nothing else. What it holds besides it can still read, as what
 *   holds a store reads that store.
 */
export interface Tasks {
  run<T>(content: (task: Task) => Promise<T>): Promise<T>;
}

class StoreTask implements Task {
  readonly at: number;
  readonly snapshot: Collection;
  readonly #store: Store;

  constructor(at: number, snapshot: Collection, store: Store) {
    this.at = at;
    this.snapshot = snapshot;
    this.#store = store;
  }

  async view<F extends ValueMap, V>(view: View<F, V>): Promise<Awaited<V>> {
    return await view.read(view.index.boundTo(this.snapshot), this);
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
  readonly #clock: () => number;

  constructor(store: Store, clock: () => number) {
    this.#store = store;
    this.#clock = clock;
  }

  async run<T>(content: (task: Task) => Promise<T>): Promise<T> {
    // The clock is read once the snapshot is taken. So where each run stamps what it writes with
    // the `at` of its task, and the clock does not go back, nothing in the snapshot is stamped later
    // than `at`.
    const snapshot = await this.#store.snapshot();
    return content(new StoreTask(this.#clock(), snapshot, this.#store));
  }
}

export const Tasks: new (store: Store, clock: () => number) => Tasks = StoreTasks;
