import { Collection, readClosedCollection } from "@estoc/collection";
import type { SchemaObject, TaggedObject } from "@estoc/object";
import { type InputReads, type Queryable, roots } from "@estoc/query";
import type { ActionOutcome } from "./action.ts";
import { type Clock, type Reading, StoreReading } from "./reading.ts";
import type { Attempt, Service } from "./service.ts";

const rootLinks = roots.linkRows();

async function readRootsNotIn(held: InputReads, candidates: readonly TaggedObject[]): Promise<TaggedObject[]> {
  const newRoots: TaggedObject[] = [];
  for (const root of candidates)
    if ((await held.bind(rootLinks.rowsWhere("link", root.link)).readRootCount()) === 0) newRoots.push(root);
  return newRoots;
}

/**
 * must: make one host alone of a store that is open, and have all that writes requests to the store write at it, as
 * the host tells which requests are new from what it committed, and takes those with no outcome that the store holds
 * when it is opened for ones that nothing attempts any more.
 */
export class ActionHost {
  readonly #queryable: Queryable;
  readonly #clock: Clock;
  readonly #services: readonly Service[];
  #lastCommit: Promise<unknown> = Promise.resolve();

  constructor(queryable: Queryable, clock: Clock, services: readonly Service[] = []) {
    this.#queryable = queryable;
    this.#clock = clock;
    this.#services = services;
  }

  async reading(): Promise<Reading> {
    return new StoreReading(this.#queryable, await this.#queryable.store.readHead());
  }

  /**
   * must: call this once when a store is opened, before anything is read of it or written at this host, as it may hold
   * requests that were committed apart from a host, that an earlier program did not answer or whose attempt was cut off.
   */
  async answerHeldRequests(): Promise<void> {
    const held = await this.#readHeld();
    await this.#commit(await this.#collectFrom((service) => service.answersAtOpening(held, this.#clock)));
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
   * must: tell what came of a request that is written here from a reading, and take one with no outcome there for one
   * that is still awaited. This waits for the attempts that it starts alone, and it starts none for a request that the
   * store held before, whose attempt may be under way.
   */
  async write(root: TaggedObject): Promise<void> {
    await this.#commit([root]);
  }

  async #commit(givenRoots: readonly TaggedObject[]): Promise<void> {
    const attempts = await this.#runAfterLastCommit(() => this.#commitNewRoots(givenRoots));
    // why: waited for whole before one that failed is told of, as the store may be released once this ends.
    const commits = await Promise.allSettled(
      attempts.map(async (attempt) => this.#commit([await attempt(this.#clock)])),
    );
    for (const commit of commits) if (commit.status === "rejected") throw commit.reason;
  }

  /** why: one commit after another, so that of two that bring one request only the first finds it new. */
  #runAfterLastCommit<T>(commit: () => Promise<T>): Promise<T> {
    const nextCommit = this.#lastCommit.then(commit, commit);
    this.#lastCommit = nextCommit;
    return nextCommit;
  }

  /**
   * why: the answers are committed with the roots, so whoever reads the roots that were committed here reads what the
   * services answered to the requests that came with them as well, and a commit that fails leaves no request behind
   * that is answered later. The attempts are collected before the commit for the same reason.
   */
  async #commitNewRoots(givenRoots: readonly TaggedObject[]): Promise<readonly Attempt[]> {
    const held = await this.#readHeld();
    const newRoots = await this.#addNewRoots(new Collection([]), givenRoots, held);
    const requests = await this.#readRequestsIn(newRoots);
    const attempts = await this.#collectFrom((service) => service.attemptsAfterCommit(requests));
    await this.#queryable.store.commit(newRoots);
    return attempts;
  }

  /**
   * why: an answer may be a request to any of the services, so the answers are added as the roots that are given are,
   * without those that the store holds, until nothing is added.
   */
  async #addNewRoots(
    newRoots: Collection<TaggedObject>,
    addedRoots: readonly TaggedObject[],
    held: InputReads,
  ): Promise<Collection<TaggedObject>> {
    const nextRoots = new Collection([...newRoots, ...(await readRootsNotIn(held, addedRoots))]);
    if (nextRoots.size === newRoots.size) return newRoots;
    const requests = await this.#readRequestsIn(nextRoots);
    const answers = await this.#collectFrom((service) => service.answersInCommit(requests, held));
    return this.#addNewRoots(nextRoots, answers, held);
  }

  async #readHeld(): Promise<InputReads> {
    return this.#queryable.readsOf(await this.#queryable.store.readHead());
  }

  async #readRequestsIn(newRoots: Collection<TaggedObject>): Promise<InputReads> {
    return this.#queryable.readsOf(await readClosedCollection(newRoots));
  }

  async #collectFrom<T>(read: (service: Service) => Promise<readonly T[]>): Promise<T[]> {
    return (await Array.fromAsync(this.#services, (service) => read(service))).flat();
  }
}
