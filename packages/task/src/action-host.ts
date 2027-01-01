import { Collection, readClosedCollection } from "@estoc/collection";
import type { SchemaObject, TaggedObject } from "@estoc/object";
import type { Queryable, QueryInput } from "@estoc/query";
import type { ActionOutcome } from "./action.ts";
import { type Clock, type Reading, StoreReading } from "./reading.ts";
import type { Service } from "./service.ts";

/** why: what an action answered with has not come to the store yet, so nothing tells when it did. */
const readInputOf = async (roots: readonly TaggedObject[]): Promise<QueryInput> => ({
  ...(await readClosedCollection(new Collection(roots))),
  readArrivals: async () => new Map(),
});

export class ActionHost {
  readonly #queryable: Queryable;
  readonly #clock: Clock;
  readonly #services: readonly Service[];

  constructor(queryable: Queryable, clock: Clock, services: readonly Service[] = []) {
    this.#queryable = queryable;
    this.#clock = clock;
    this.#services = services;
  }

  async reading(): Promise<Reading> {
    return new StoreReading(this.#queryable, await this.#queryable.store.readHead());
  }

  /**
   * must: call this when a store is opened and before it is read, as it may hold requests that were committed apart
   * from this host or that an earlier program did not answer.
   */
  async answerHeldRequests(): Promise<void> {
    await this.#commit(await this.#answersOver(() => this.#queryable.store.readHead()));
  }

  /**
   * - must: perform only an action that is trusted with the store, as it is given a reading of the whole of it and
   *   its roots are committed as it gives them.
   * - must: tell what the store makes of what an action gave from a reading taken afterwards and not from its
   *   result. Other actions may commit after the action was given its reading, and its roots may bring in
   *   objects of its request along with them.
   * - why: the answers are committed with the roots, so no head holds a request that came with them without its answer.
   * - why: the request takes no part in inferring `T`, so it is checked against the request that `action` takes.
   */
  async perform<T extends TaggedObject, R extends SchemaObject>(
    action: { readonly perform: (request: T, reading: Reading, clock: Clock) => Promise<ActionOutcome<R>> },
    request: NoInfer<T>,
  ): Promise<ActionOutcome<R>> {
    const outcome = await action.perform(request, await this.reading(), this.#clock);
    await this.#commit([...outcome.roots, ...(await this.#answersOver(() => readInputOf(outcome.roots)))]);
    return outcome;
  }

  async #answersOver(readInput: () => Promise<QueryInput>): Promise<TaggedObject[]> {
    const answers: TaggedObject[] = [];
    for (const service of this.#services)
      answers.push(...(await service.answersOver(this.#queryable.readsOf(await readInput()))));
    return answers;
  }

  #commit(roots: readonly TaggedObject[]): Promise<void> {
    return this.#queryable.store.commit({ roots, at: this.#clock() });
  }
}
