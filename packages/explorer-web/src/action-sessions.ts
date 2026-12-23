import { type Rendering, readRendering } from "@estoc/inspector";
import type { Link, TaggedObject } from "@estoc/object";
import { type ActionForm, type ActionSource, readRequestOf } from "./action-page.ts";
import type { ActionPlace, HistoryEntryID } from "./place.ts";
import { settleReading } from "./settle-reading.ts";

export type ActionState =
  | { readonly kind: "performing" }
  | { readonly kind: "failed"; readonly error: unknown }
  | {
      readonly kind: "performed";
      readonly result: TaggedObject;
      readonly commits: readonly Link<unknown>[];
      readonly resultRendering: Promise<PromiseSettledResult<Rendering>>;
    };

/**
 * why: the session is kept apart from the page, as the runtime gives a reply once and keeps none, so
 * leaving the page of an action for a blob that its result links to would otherwise lose the result.
 */
export class ActionSession {
  readonly #source: ActionSource;
  #texts: ReadonlyMap<string, string> = new Map();
  #state: ActionState | undefined;
  readonly #listeners = new Set<() => void>();

  constructor(source: ActionSource) {
    this.#source = source;
  }

  get state(): ActionState | undefined {
    return this.#state;
  }

  subscribe(onChange: () => void): () => void {
    this.#listeners.add(onChange);
    return () => this.#listeners.delete(onChange);
  }

  textOf(field: string): string {
    return this.#texts.get(field) ?? "";
  }

  setText(field: string, text: string): void {
    this.#texts = new Map(this.#texts).set(field, text);
    this.#notify();
  }

  async perform(form: ActionForm): Promise<void> {
    const texts = this.#texts;
    this.#setState({ kind: "performing" });
    try {
      const { result, commits } = await this.#source.performEncoded(await readRequestOf(form, texts, this.#source));
      const resultRendering = settleReading(readRendering(result, this.#source));
      this.#setState({ kind: "performed", result, commits, resultRendering });
    } catch (error) {
      this.#setState({ kind: "failed", error });
    }
  }

  #setState(state: ActionState): void {
    this.#state = state;
    this.#notify();
  }

  #notify(): void {
    for (const onChange of this.#listeners) onChange();
  }
}

export class ActionSessions {
  readonly #source: ActionSource;
  readonly #sessions = new Map<Link<unknown>, ActionSession>();
  readonly #filledHistoryEntries = new Set<HistoryEntryID>();

  constructor(source: ActionSource) {
    this.#source = source;
  }

  sessionOf(action: Link<unknown>): ActionSession {
    const session = this.#sessions.get(action) ?? new ActionSession(this.#source);
    this.#sessions.set(action, session);
    return session;
  }

  enter({ action, filledField }: ActionPlace, historyEntry: HistoryEntryID): void {
    if (filledField === undefined || this.#filledHistoryEntries.has(historyEntry)) return;
    this.#filledHistoryEntries.add(historyEntry);
    this.sessionOf(action).setText(filledField.name, filledField.link);
  }
}
