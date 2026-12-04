import type { ValueMap } from "@estoc/object";
import type { Reading } from "@estoc/store";
import type { ListedAction } from "./action.ts";

export interface TriggerHost<Q extends ValueMap> {
  reading(): Promise<Reading>;
  blobCountPast(blobCount: number): Promise<number>;
  // why: a property, since the compiler compares the parameters of a method both ways, and would take a host
  // for the host of a request that leaves out fields of its own.
  readonly perform: (request: Q) => Promise<void>;
}

export class Trigger<Q extends ValueMap = ValueMap> {
  readonly action: ListedAction<Q>;
  readonly #run: (host: TriggerHost<Q>, signal: AbortSignal) => Promise<void>;

  /**
   * - must: `action` takes each request as one that an outsider wrote, where `run` hands on what came to it
   *   from outside the store.
   * - must: `run` ends once `signal` aborts.
   * - why: `action` alone says what `Q` is, since `Q` read of `run` as well widens to the request of a function
   *   that was written for another action.
   */
  constructor(action: ListedAction<Q>, run: (host: TriggerHost<NoInfer<Q>>, signal: AbortSignal) => Promise<void>) {
    this.action = action;
    this.#run = run;
  }

  run(host: TriggerHost<Q>, signal: AbortSignal): Promise<void> {
    return this.#run(host, signal);
  }
}
