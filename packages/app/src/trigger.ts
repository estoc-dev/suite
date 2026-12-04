import type { ValueMap } from "@estoc/object";
import type { Reading } from "@estoc/store";
import type { ListedAction } from "./action.ts";

export interface TriggerHost<Q extends ValueMap> {
  reading(): Promise<Reading>;
  perform(request: Q): Promise<void>;
}

export class Trigger<Q extends ValueMap = ValueMap> {
  readonly action: ListedAction<Q>;
  readonly #run: (host: TriggerHost<Q>, signal: AbortSignal) => Promise<void>;

  /**
   * - must: `action` takes each request as one that an outsider wrote, where `run` hands on what came to it
   *   from outside the store.
   * - must: `run` ends once `signal` aborts.
   */
  constructor(action: ListedAction<Q>, run: (host: TriggerHost<Q>, signal: AbortSignal) => Promise<void>) {
    this.action = action;
    this.#run = run;
  }

  // why: it is async, so what the function throws before it returns a promise fails the promise of this call.
  async run(host: TriggerHost<Q>, signal: AbortSignal): Promise<void> {
    await this.#run(host, signal);
  }
}
