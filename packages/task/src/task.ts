import type { Blob, Closure, Link, TaggedObject } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Batch, Snapshot } from "@estoc/store";

export interface Reading {
  readonly at: UnixMilliseconds;
  readonly snapshot: QueryableSnapshot;
  get(link: Link<unknown>): Promise<Blob | undefined>;
  closure(link: Link<unknown>): Promise<Closure<TaggedObject>>;
  readObject(link: Link<unknown>): Promise<TaggedObject>;
  readReceivedObject(link: Link<unknown>, blobs: Iterable<Blob>): Promise<TaggedObject>;
}

export interface TaskOutcome<O> {
  readonly output: O;
  readonly batch?: Batch | undefined;
}

/** must: run only a task you trust with the store. Beyond the reading, it can use whatever it was made with. */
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
  readonly snapshot: QueryableSnapshot;
  readonly #blobs: Snapshot;

  constructor(at: UnixMilliseconds, blobs: Snapshot, snapshot: QueryableSnapshot) {
    this.at = at;
    this.#blobs = blobs;
    this.snapshot = snapshot;
  }

  get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#blobs.get(link);
  }

  closure(link: Link<unknown>): Promise<Closure<TaggedObject>> {
    return this.#blobs.closure(link);
  }

  readObject(link: Link<unknown>): Promise<TaggedObject> {
    return this.#blobs.readObject(link);
  }

  readReceivedObject(link: Link<unknown>, blobs: Iterable<Blob>): Promise<TaggedObject> {
    return this.#blobs.readReceivedObject(link, blobs);
  }
}

class StoreTasks implements Tasks {
  readonly #queryable: Queryable;
  readonly #clock: () => UnixMilliseconds;
  readonly #tellRevision: (revision: number) => void;

  constructor(
    queryable: Queryable,
    clock: () => UnixMilliseconds,
    tellRevision: (revision: number) => void = () => {},
  ) {
    this.#queryable = queryable;
    this.#clock = clock;
    this.#tellRevision = tellRevision;
  }

  async reading(): Promise<Reading> {
    /**
     * why: the clock is read once the snapshot is taken. So where each task stamps what it proposes
     * with the `at` of its reading, and the clock does not go back, nothing in the snapshot is stamped
     * later than `at`.
     */
    const blobs = await this.#queryable.store.snapshot();
    return new StoreReading(this.#clock(), blobs, new QueryableSnapshot(this.#queryable, blobs));
  }

  async run<O>(task: Task<O>): Promise<Awaited<O>> {
    const { output, batch } = await settledOutcomeOf(task, await this.reading());
    if (batch !== undefined) this.#tellRevision(await this.#queryable.store.commit(batch));
    return output;
  }
}

/**
 * must: `tellRevision` does not throw. It is called with the revision the store is at once
 * the batch of a task is put, and where it throws, the run of that task fails though its batch is held.
 */
export const Tasks: new (
  queryable: Queryable,
  clock: () => UnixMilliseconds,
  tellRevision?: (revision: number) => void,
) => Tasks = StoreTasks;
