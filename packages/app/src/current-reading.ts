import type { Link } from "@estoc/object";
import type { Client } from "./client.ts";
import { HeldState, type PageState } from "./page-state.ts";
import type { PagedSnapshot } from "./paged-snapshot.ts";
import type { Failure } from "./submission.ts";

/**
 * why: what was read before a reading failed is named apart, as the page may have written since, and a write that
 * starts from the earlier value would put that value back.
 */
export type ReadingState<V> =
  | { readonly kind: "unread" }
  | { readonly kind: "read"; readonly value: V }
  | { readonly kind: "failed"; readonly failure: Failure; readonly earlierValue: V | undefined };

export function selectLastValue<V>(state: ReadingState<V>): V | undefined {
  if (state.kind === "unread") return undefined;
  return state.kind === "read" ? state.value : state.earlierValue;
}

interface Reading<V> {
  readonly snapshot: Link<unknown>;
  readonly value: V;
}

export class CurrentReading<V> implements PageState<ReadingState<V>> {
  readonly #source: Pick<Client, "snapshot" | "readHeadOtherThan">;
  readonly #readValue: (snapshot: PagedSnapshot) => Promise<V>;
  readonly #state = new HeldState<ReadingState<V>>({ kind: "unread" });
  #lastAttempt: Promise<unknown> = Promise.resolve();
  #nextReading = Promise.withResolvers<Reading<V>>();
  #isFollowing = false;

  constructor(
    source: Pick<Client, "snapshot" | "readHeadOtherThan">,
    readValue: (snapshot: PagedSnapshot) => Promise<V>,
  ) {
    this.#source = source;
    this.#readValue = readValue;
  }

  get current(): ReadingState<V> {
    return this.#state.current;
  }

  readonly subscribe = (onChange: () => void): (() => void) => {
    const unsubscribe = this.#state.subscribe(onChange);
    void this.#follow();
    return unsubscribe;
  };

  /**
   * why: it does not fail where the reading does, as `current` tells of that, and whoever asked goes on with the first
   * value that is read from then on.
   */
  async readAgain(): Promise<V> {
    return (await this.#readNext()).value;
  }

  async readAfter(write: () => Promise<unknown>): Promise<V> {
    const { value, writeFailure } = await this.#endAndRead(write);
    if (writeFailure !== undefined) throw writeFailure.error;
    return value;
  }

  /** why: what was to be written is looked for where the write fails as well, as it may fail after it is committed. */
  async findAfter<T>(
    write: () => Promise<unknown>,
    find: (value: V) => T | undefined,
    problemOfAbsence: string,
  ): Promise<T> {
    const { value, writeFailure } = await this.#endAndRead(write);
    const match = find(value);
    if (match !== undefined) return match;
    throw writeFailure === undefined ? new Error(problemOfAbsence) : writeFailure.error;
  }

  async #endAndRead(
    write: () => Promise<unknown>,
  ): Promise<{ readonly value: V; readonly writeFailure: Failure | undefined }> {
    const writeFailure = await write().then(
      () => undefined,
      (error: unknown): Failure => ({ error }),
    );
    return { value: await this.readAgain(), writeFailure };
  }

  async #readNext(): Promise<Reading<V>> {
    return (await this.#attemptNext()) ?? this.#nextReading.promise;
  }

  /**
   * why: one reading after another, as one that was asked for earlier would otherwise end after a later one and be
   * shown in its place.
   */
  #attemptNext(): Promise<Reading<V> | undefined> {
    const attempt = this.#lastAttempt.then(() => this.#attempt());
    this.#lastAttempt = attempt;
    return attempt;
  }

  async #attempt(): Promise<Reading<V> | undefined> {
    let reading: Reading<V>;
    try {
      const snapshot = await this.#source.snapshot();
      reading = { snapshot: snapshot.name, value: await this.#readValue(snapshot) };
    } catch (error) {
      this.#fail(error);
      return undefined;
    }
    this.#state.current = { kind: "read", value: reading.value };
    this.#nextReading.resolve(reading);
    this.#nextReading = Promise.withResolvers();
    return reading;
  }

  #fail(error: unknown): void {
    this.#state.current = { kind: "failed", failure: { error }, earlierValue: selectLastValue(this.#state.current) };
  }

  async #follow(): Promise<void> {
    if (this.#isFollowing) return;
    this.#isFollowing = true;
    let reading = await this.#readNext();
    while (this.#state.isObserved) {
      const hasOtherHead = await this.#source.readHeadOtherThan(reading.snapshot).then(
        () => true,
        (error: unknown) => {
          this.#fail(error);
          return false;
        },
      );
      if (this.#state.isObserved) reading = await (hasOtherHead ? this.#readNext() : this.#nextReading.promise);
    }
    this.#isFollowing = false;
  }
}
