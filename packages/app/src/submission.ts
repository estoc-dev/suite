import { HeldState, type PageState } from "./page-state.ts";

export interface Failure {
  readonly error: unknown;
}

export interface SubmissionState {
  readonly isRunning: boolean;
  readonly failure: Failure | undefined;
}

export class Submission implements PageState<SubmissionState> {
  readonly #state = new HeldState<SubmissionState>({ isRunning: false, failure: undefined });
  readonly subscribe = this.#state.subscribe;

  get current(): SubmissionState {
    return this.#state.current;
  }

  /** must: run one task of a submission at a time, as the state is that of the one that was run last. */
  async run(task: () => Promise<void>): Promise<void> {
    this.#state.current = { isRunning: true, failure: undefined };
    const failure = await task().then(
      () => undefined,
      (error: unknown) => ({ error }),
    );
    this.#state.current = { isRunning: false, failure };
  }
}
