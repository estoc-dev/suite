import { type Closed, Collection, readClosedCollection } from "@estoc/collection";
import type { Blob, SchemaObject, TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import type { ActionOutcome } from "./action.ts";
import { type Clock, type Reading, StoreReading } from "./reading.ts";
import type { Service } from "./service.ts";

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
   * from this host, that came no later than what they need or that an earlier program did not answer.
   */
  async answerHeldRequests(): Promise<void> {
    await this.#commit(await this.#collectAnswers(await this.#queryable.store.readHead()));
  }

  /**
   * - must: perform only an action that is trusted with the store, as it is given a reading of the whole of it and
   *   its roots are committed as it gives them.
   * - must: tell what the store makes of what an action gave from a reading taken afterwards and not from its
   *   result. Other actions may commit after the action was given its reading, and its roots may bring in
   *   objects of its request along with them.
   * - why: the request takes no part in inferring `T`, so it is checked against the request that `action` takes.
   */
  async perform<T extends TaggedObject, R extends SchemaObject>(
    action: { readonly perform: (request: T, reading: Reading, clock: Clock) => Promise<ActionOutcome<R>> },
    request: NoInfer<T>,
  ): Promise<ActionOutcome<R>> {
    const outcome = await action.perform(request, await this.reading(), this.#clock);
    await this.#commit(outcome.roots);
    return outcome;
  }

  /**
   * must: tell whether a request that is written here was answered from a reading taken afterwards, as one that no
   * service answers is written all the same.
   */
  async write(root: TaggedObject): Promise<void> {
    await this.#commit([root]);
  }

  /**
   * why: the answers are committed with the roots, so whoever reads the roots that were committed here reads what the
   * services answered to the requests that came with them as well, and a commit that fails leaves no request behind
   * that is answered later.
   */
  async #commit(roots: readonly TaggedObject[]): Promise<void> {
    await this.#queryable.store.commit(await this.#collectRootsWithAnswers(new Collection(roots)));
  }

  /** why: asked until nothing is added, as an answer may be a request to any of the services. */
  async #collectRootsWithAnswers(roots: Collection<TaggedObject>): Promise<Collection<TaggedObject>> {
    const rootsWithAnswers = new Collection([
      ...roots,
      ...(await this.#collectAnswers(await readClosedCollection(roots))),
    ]);
    return rootsWithAnswers.size === roots.size ? roots : this.#collectRootsWithAnswers(rootsWithAnswers);
  }

  async #collectAnswers(input: Closed<Collection<Blob>>): Promise<TaggedObject[]> {
    const requests = this.#queryable.readsOf(input);
    const held = this.#queryable.readsOf(await this.#queryable.store.readHead());
    const answers: TaggedObject[] = [];
    for (const service of this.#services) answers.push(...(await service.answersOver(requests, held)));
    return answers;
  }
}
