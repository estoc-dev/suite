import type { Link, SchemaObject, TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import type { ActionOutcome } from "./action.ts";
import { type Clock, type Reading, StoreReading } from "./reading.ts";

export class ActionHost {
  readonly #queryable: Queryable;
  readonly #clock: Clock;
  readonly #requestsBeingRecorded = new Set<Link<unknown>>();

  constructor(queryable: Queryable, clock: Clock) {
    this.#queryable = queryable;
    this.#clock = clock;
  }

  async reading(): Promise<Reading> {
    return new StoreReading(this.#queryable, await this.#queryable.store.readHead());
  }

  /**
   * - must: perform only an action that is trusted with the store, as it is given a reading of the whole of it and
   *   its roots are committed as it gives them.
   * - must: tell what the store makes of what an action gave from a reading taken afterwards and not from its
   *   result. Other actions may commit after the action was given its reading, and its roots may bring in
   *   objects of its request along with them.
   * - must: one host at a time performs over a store an action that is performed once. The store has no step that
   *   reads and then writes, so a request is kept from a second run by what this host is recording and by what the
   *   store records, and two hosts may each run it before either has recorded it.
   * - must: take a request of such an action that the store records as a root, where it records nothing of what
   *   the action gave, as one whose run may or may not have done what it does outside the store.
   * - why: the request takes no part in inferring `T`, so it is checked against the request that `action` takes.
   */
  async perform<T extends TaggedObject, R extends SchemaObject>(
    action: {
      readonly isPerformedOnce: boolean;
      readonly perform: (request: T, reading: Reading, clock: Clock) => Promise<ActionOutcome<R>>;
    },
    request: NoInfer<T>,
  ): Promise<ActionOutcome<R>> {
    if (action.isPerformedOnce) await this.#recordOnce(request);
    const outcome = await action.perform(request, await this.reading(), this.#clock);
    await this.#queryable.store.commit({ roots: outcome.roots, at: this.#clock() });
    return outcome;
  }

  async #recordOnce(request: TaggedObject): Promise<void> {
    const { link } = request;
    // why: held before anything is awaited and until the store records the request, so of two calls with one
    // request the later is refused whichever the store answers first.
    if (this.#requestsBeingRecorded.has(link)) throw new Error(`${link} is performed already`);
    this.#requestsBeingRecorded.add(link);
    try {
      const roots = await (await this.#queryable.store.readHead()).readRoots();
      if (roots.get(link) !== undefined) throw new Error(`${link} was performed already`);
      await this.#queryable.store.commit({ roots: [request], at: this.#clock() });
    } finally {
      this.#requestsBeingRecorded.delete(link);
    }
  }
}
