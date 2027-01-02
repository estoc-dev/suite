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

  async run(task: () => Promise<void>): Promise<void> {
    if (this.current.isRunning) throw new Error("a submission runs one task at a time");
    this.#state.current = { isRunning: true, failure: undefined };
    const failure = await task().then(
      () => undefined,
      (error: unknown) => ({ error }),
    );
    this.#state.current = { isRunning: false, failure };
  }
}
