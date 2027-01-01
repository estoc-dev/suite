import { type Closed, Collection, readClosedCollection } from "@estoc/collection";
import type { Blob, SchemaObject, TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import type { ActionOutcome } from "./action.ts";
import { type Clock, type Reading, StoreReading } from "./reading.ts";
import type { Service } from "./service.ts";

export class ActionHost {
  readonly #queryable: Queryable;
  readonly #clock: Clock;
  readonly #commitServices: readonly Service[];
  readonly #headServices: readonly Service[];

  constructor(queryable: Queryable, clock: Clock, services: readonly Service[] = []) {
    this.#queryable = queryable;
    this.#clock = clock;
    this.#commitServices = services.filter(({ answersInCommit }) => answersInCommit);
    this.#headServices = services.filter(({ answersInCommit }) => !answersInCommit);
  }

  async reading(): Promise<Reading> {
    return new StoreReading(this.#queryable, await this.#queryable.store.readHead());
  }

  /**
   * must: call this when a store is opened and before it is read, as it may hold requests that were committed apart
   * from this host, that were not answered before the store was closed or that an earlier program did not answer.
   */
  async answerHeldRequests(): Promise<void> {
    await this.#commit(await this.#answersOfHead([...this.#commitServices, ...this.#headServices]));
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
    await this.#record(outcome.roots);
    return outcome;
  }

  /**
   * must: tell whether a request that is written here was answered from a reading taken afterwards, as one that no
   * service answers is written all the same.
   */
  async write(root: TaggedObject): Promise<void> {
    await this.#record([root]);
  }

  /**
   * why: the roots are committed before the services are asked of the head, so a request among them is held and is
   * answered when the store is next opened where the program ends before it is answered here.
   */
  async #record(roots: readonly TaggedObject[]): Promise<void> {
    await this.#commit(roots);
    const answers = await this.#answersOfHead(this.#headServices);
    if (answers.length > 0) await this.#commit(answers);
  }

  /**
   * why: the answers are committed with the roots, so whoever reads the roots that were committed here reads what the
   * services answered to the requests that came with them as well.
   */
  async #commit(roots: readonly TaggedObject[]): Promise<void> {
    const answers = await this.#answersOver(this.#commitServices, () => readClosedCollection(new Collection(roots)));
    await this.#queryable.store.commit([...roots, ...answers]);
  }

  #answersOfHead(services: readonly Service[]): Promise<TaggedObject[]> {
    return this.#answersOver(services, () => this.#queryable.store.readHead());
  }

  async #answersOver(
    services: readonly Service[],
    readInput: () => Promise<Closed<Collection<Blob>>>,
  ): Promise<TaggedObject[]> {
    const answers: TaggedObject[] = [];
    for (const service of services)
      answers.push(...(await service.answersOver(this.#queryable.readsOf(await readInput()))));
    return answers;
  }
}
