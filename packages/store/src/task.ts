import type { ValueMap } from "@estoc/object";
import type { Collection } from "./collection.ts";
import type { Store } from "./store.ts";
import type { View } from "./view.ts";

/**
 * One reading of what changes while a program runs: the time, and the blobs a store holds. What
 * works from a task works from the same time and the same blobs however long it takes.
 *
 * `at` is in milliseconds since the Unix epoch.
 */
export interface Task {
  readonly at: number;
  readonly snapshot: Collection;
  view<F extends ValueMap, V>(view: View<F, V>): Promise<Awaited<V>>;
}

/**
 * Each run is a task of its own, a run inside another included.
 *
 * - What is written during a run is no part of its task's snapshot, so reading it takes another
 *   run.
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
