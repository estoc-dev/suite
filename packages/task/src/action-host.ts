import type { SchemaObject, TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import type { ActionOutcome } from "./action.ts";
import { type Clock, type Reading, StoreReading } from "./reading.ts";

export class ActionHost {
  readonly #queryable: Queryable;
  readonly #clock: Clock;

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
   * - why: `action` alone says what `T` is, so a request written for another action is refused where it is passed.
   */
  async perform<T extends TaggedObject, R extends SchemaObject>(
    action: { readonly perform: (request: T, reading: Reading, clock: Clock) => Promise<ActionOutcome<R>> },
    request: NoInfer<T>,
  ): Promise<ActionOutcome<R>> {
    const outcome = await action.perform(request, await this.reading(), this.#clock);
    await this.#queryable.store.commit({ roots: outcome.roots, at: this.#clock() });
    return outcome;
  }
}
