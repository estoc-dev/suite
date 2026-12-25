import type { Blob, Link, TaggedObject } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Batch, Snapshot } from "@estoc/store";

export interface Reading extends Pick<QueryableSnapshot, "revision" | "rowsOf" | "rowCountOf" | "rowsInOrderOf"> {
  readonly at: UnixMilliseconds;
  get(link: Link<unknown>): Promise<Blob | undefined>;
  readObject(link: Link<unknown>): Promise<TaggedObject>;
  readUnheldBlobs(root: TaggedObject): Promise<Blob[]>;
}

export interface TaskOutcome<O> {
  readonly output: O;
  /**
   * must: give as a root a statement that the program composed itself, and put an object that came from elsewhere
   * inside one, as `ReceiveBundleTask` does. What reads the records of the store takes every root for a
   * statement recorded here, and nothing checks whose it is.
   */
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

class StoreReading extends QueryableSnapshot implements Reading {
  readonly at: UnixMilliseconds;
  readonly #blobs: Snapshot;

  constructor(queryable: Queryable, blobs: Snapshot, at: UnixMilliseconds) {
    super(queryable, blobs);
    this.at = at;
    this.#blobs = blobs;
  }

  get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#blobs.get(link);
  }

  readObject(link: Link<unknown>): Promise<TaggedObject> {
    return this.#blobs.readObject(link);
  }

  readUnheldBlobs(root: TaggedObject): Promise<Blob[]> {
    return this.#blobs.readUnheldBlobs(root);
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
     * why: the clock is read once the snapshot is taken. So where the tasks run here stamp their
     * statements with the `at` of their reading, and the clock does not go back, no such statement in
     * the snapshot is stamped later than `at`.
     */
    const blobs = await this.#queryable.store.snapshot();
    return new StoreReading(this.#queryable, blobs, this.#clock());
  }

  async run<O>(task: Task<O>): Promise<Awaited<O>> {
    const reading = await this.reading();
    const { output, batch } = await settledOutcomeOf(task, reading);
    if (batch === undefined) return output;
    const roots = Array.from(batch.roots);
    // why: read over the reading of the task and not left to the commit, which passes a blob that another batch
    // brought in since. A statement is stamped with the `at` of the reading, so what it says came in by then is
    // whole there.
    for (const root of roots) await reading.readUnheldBlobs(root);
    this.#tellRevision(await this.#queryable.store.commit({ roots }));
    return output;
  }
}

/**
 * - must: give a queryable whose store has for roots only statements that the programs committing to it
 *   composed themselves, those it has already and those committed while the tasks run. What reads the records
 *   of the store takes every root for one, and neither a schema nor a link tells where a root came from.
 * - must: `tellRevision` does not throw. It is called with the revision the store is at once
 *   the batch of a task is put, and where it throws, the run of that task fails though its batch is held.
 */
export const Tasks: new (
  queryable: Queryable,
  clock: () => UnixMilliseconds,
  tellRevision?: (revision: number) => void,
) => Tasks = StoreTasks;
