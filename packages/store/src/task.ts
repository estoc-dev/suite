import type { ValueMap } from "@estoc/object";
import type { Collection } from "./collection.ts";
import type { Store } from "./store.ts";
import type { View } from "./view.ts";

/**
 * One reading of what changes while a program runs: the time, and the blobs a store holds.
 *
 * - The rows of `snapshot`, and of each view that `view` reads, are of the blobs the store held when
 *   the task began, however long the task takes.
 * - What a view reads by link is read from the store as it is by then, which may hold more than the
 *   snapshot does. A link names a blob by its content, so the blob that a link from a row reads is
 *   the same whenever the store holds it.
 * - `at` is in milliseconds since the Unix epoch.
 */
export interface Task {
  readonly at: number;
  readonly snapshot: Collection;
  view<F extends ValueMap, V>(view: View<F, V>): Promise<Awaited<V>>;
}

/**
 * Each run is a task of its own, a run inside another included.
 *
 * - What is written during a run is no part of its task's snapshot, so it takes another run for the
 *   rows of a view to take it in.
 * - What is run is given a task and nothing else. What it holds besides, a store among them, it can
 *   still read.
 */
export class Tasks {
  readonly #store: Store;
  readonly #clock: () => number;

  constructor(store: Store, clock: () => number) {
    this.#store = store;
    this.#clock = clock;
  }

  async run<T>(content: (task: Task) => Promise<T>): Promise<T> {
    const store = this.#store;
    // The clock is read once the snapshot is taken. So where each run stamps what it writes with
    // the `at` of its task, and the clock does not go back, nothing in the snapshot is stamped later
    // than `at`.
    const snapshot = await store.snapshot();
    const at = this.#clock();
    return content({
      at,
      snapshot,
      view: async <F extends ValueMap, V>(view: View<F, V>): Promise<Awaited<V>> =>
        await view.read(view.index.boundTo(snapshot), store),
    });
  }
}
