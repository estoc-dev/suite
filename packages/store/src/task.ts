import type { Reader, ValueMap } from "@estoc/object";
import type { Collection } from "./collection.ts";
import type { Store } from "./store.ts";
import type { View } from "./view.ts";

/**
 * One reading of what changes while a program runs: the time, and the blobs a store holds. What
 * works from a task works from the same time and the same blobs however long it takes.
 *
 * - What is written during a task is no part of its snapshot, so reading it takes another task.
 * - `at` is by the clock given, in milliseconds since the Unix epoch.
 * - A task does not keep a holder of the store from reading the store itself.
 */
export class Task {
  readonly at: number;
  readonly snapshot: Collection;
  readonly #reader: Reader;

  private constructor(at: number, snapshot: Collection, reader: Reader) {
    this.at = at;
    this.snapshot = snapshot;
    this.#reader = reader;
  }

  static async begin(store: Store, clock: () => number): Promise<Task> {
    // The clock is read once the snapshot is taken. So where each task stamps what it writes with
    // its own `at`, and the clock does not go back, nothing in the snapshot is stamped later than
    // `at`.
    const snapshot = await store.snapshot();
    return new Task(clock(), snapshot, store);
  }

  async view<F extends ValueMap, V>(view: View<F, V>): Promise<Awaited<V>> {
    return await view.read(view.index.boundTo(this.snapshot), this.#reader);
  }
}
