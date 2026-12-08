import type { Bytes, Link } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Batch } from "./batch.ts";
import type { Collection } from "./collection.ts";
import type { CollectionQueryable } from "./collection-queryable.ts";
import type { Snapshot } from "./store.ts";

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
 * must: a task is given a reading and nothing else, and still reads what it was made with, as what
 * holds a store reads that store; a task is no boundary on what it reads.
 */
export interface Task<O> {
  /**
   * why: a function property and not a method, because TypeScript compares the parameters of a
   * method both ways. As a property, a task that asks for more than a reading is refused where it
   * is assigned.
   */
  readonly outcomeAt: (reading: Reading) => Promise<TaskOutcome<O>>;
}

export interface Tasks {
  reading(): Promise<Reading>;
  run<O>(task: Task<O>): Promise<Awaited<O>>;
}

/**
 * why: a task whose output is a promise has answered once that is fulfilled. What runs a task takes
 * the outcome here, so where it then fails over the batch, it leaves no output still to be rejected.
 */
export async function settledOutcomeOf<O>(task: Task<O>, reading: Reading): Promise<TaskOutcome<Awaited<O>>> {
  const outcome = await task.outcomeAt(reading);
  return { output: await outcome.output, batch: outcome.batch };
}

class StoreReading implements Reading {
  readonly at: UnixMilliseconds;
  readonly snapshot: Collection;
  readonly #blobs: Snapshot;

  constructor(at: UnixMilliseconds, blobs: Snapshot, snapshot: Collection) {
    this.at = at;
    this.#blobs = blobs;
    this.snapshot = snapshot;
  }

  get<T>(link: Link<T>): Promise<Bytes<T> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined>;
  get(link: Link<unknown>): Promise<Bytes<unknown> | undefined> {
    return this.#blobs.get(link);
  }

  closure(link: Link<unknown>): Promise<ReadonlyMap<Link<unknown>, Uint8Array>> {
    return this.#blobs.closure(link);
  }
}

class StoreTasks implements Tasks {
  readonly #queryable: CollectionQueryable;
  readonly #clock: () => UnixMilliseconds;
  readonly #tellBlobCount: (blobCount: number) => void;

  constructor(
    queryable: CollectionQueryable,
    clock: () => UnixMilliseconds,
    tellBlobCount: (blobCount: number) => void = () => {},
  ) {
    this.#queryable = queryable;
    this.#clock = clock;
    this.#tellBlobCount = tellBlobCount;
  }

  async reading(): Promise<Reading> {
    /**
     * why: the clock is read once the snapshot is taken. So where each task stamps what it proposes
     * with the `at` of its reading, and the clock does not go back, nothing in the snapshot is stamped
     * later than `at`.
     */
    const blobs = await this.#queryable.store.snapshot();
    const snapshot = await this.#queryable.snapshotAt(blobs.blobCount);
    return new StoreReading(this.#clock(), blobs, snapshot);
  }

  async run<O>(task: Task<O>): Promise<Awaited<O>> {
    const { output, batch } = await settledOutcomeOf(task, await this.reading());
    if (batch !== undefined) this.#tellBlobCount(await this.#queryable.store.commit(batch));
    return output;
  }
}

/**
 * must: `tellBlobCount` does not throw. It is called with the count of blobs the store holds once
 * the batch of a task is put, and where it throws, the run of that task fails though its batch is held.
 */
export const Tasks: new (
  queryable: CollectionQueryable,
  clock: () => UnixMilliseconds,
  tellBlobCount?: (blobCount: number) => void,
) => Tasks = StoreTasks;
