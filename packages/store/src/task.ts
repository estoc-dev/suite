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

export interface TaskOutcome<O> {
  readonly output: O;
  readonly batch?: Batch | undefined;
}

/**
 * must: a task is given its input and a reading and nothing else, and still reads what it holds
 * besides, as what holds a store reads that store; a task is no boundary on what it reads.
 */
export type Task<I, O> = (input: I, reading: Reading) => Promise<TaskOutcome<O>>;

export interface Tasks {
  reading(): Promise<Reading>;
  run<I, O>(task: Task<I, O>, input: I): Promise<O>;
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

class StoreTasks implements Tasks {
  readonly #store: Store;
  readonly #clock: () => UnixMilliseconds;

  constructor(store: Store, clock: () => UnixMilliseconds) {
    this.#store = store;
    this.#clock = clock;
  }

  async reading(): Promise<Reading> {
    /**
     * why: the clock is read once the snapshot is taken. So where each task stamps what it proposes
     * with the `at` of its reading, and the clock does not go back, nothing in the snapshot is stamped
     * later than `at`.
     */
    const snapshot = await this.#store.snapshot();
    return new StoreReading(this.#clock(), snapshot);
  }

  async run<I, O>(task: Task<I, O>, input: I): Promise<O> {
    const { output, batch } = await task(input, await this.reading());
    if (batch !== undefined) await this.#store.commit(batch);
    return output;
  }
}

export const Tasks: new (store: Store, clock: () => UnixMilliseconds) => Tasks = StoreTasks;
