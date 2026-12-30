import type { DataWithTargetsOf, Link, SchemaObject } from "@estoc/object";
import type { Reading } from "@estoc/task";
import type { ListedAction } from "./action.ts";

export interface TriggerHost<Q extends SchemaObject> {
  reading(): Promise<Reading>;
  waitForHeadOtherThan(name: Link<unknown>): Promise<void>;
  // why: a property, since the compiler compares the parameters of a method both ways, and would take a host
  // for the host of a request that leaves out fields of its own.
  readonly perform: (request: DataWithTargetsOf<Q>) => Promise<void>;
}

export class Trigger<Q extends SchemaObject = SchemaObject> {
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

const RETRY_DELAY_MILLISECONDS = 1000;

// why: a listener that is added once the signal has aborted is not called, so that is asked first.
export function delayRetryUnlessAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, RETRY_DELAY_MILLISECONDS);
    signal.addEventListener("abort", end);
  });
}

/**
 * why: a failure of `run` is thrown no further and `run` is called again after a delay, as it leaves what a
 * head that was not read does: this to do again.
 */
export async function runAtEachHead<Q extends SchemaObject>(
  host: TriggerHost<Q>,
  signal: AbortSignal,
  run: (reading: Reading) => Promise<void>,
): Promise<void> {
  while (!signal.aborted) {
    try {
      const reading = await host.reading();
      await run(reading);
      await host.waitForHeadOtherThan(await reading.readName());
      continue;
    } catch {
      // why: caught and not thrown on, so that `run` is called again once the delay below ends.
    }
    await delayRetryUnlessAborted(signal);
  }
}
