import type { LinkPage } from "@estoc/app";
import type { Blob, Link, SchemaObject } from "@estoc/object";
import { type ActionForm, type ActionSource, readActionForms, readResultPage, requestOf } from "./action-page.ts";
import type { BlobPage } from "./blob-page.ts";
import { shownLinkLimit } from "./link-page.ts";
import type { ActionPlace } from "./place.ts";
import { settled } from "./settled.ts";

export type ActionState =
  | { readonly kind: "performing" }
  | { readonly kind: "failed"; readonly error: unknown }
  | {
      readonly kind: "performed";
      readonly result: Blob;
      readonly commits: readonly Link<unknown>[];
      readonly resultPage: Promise<PromiseSettledResult<BlobPage>>;
    };

/**
 * why: the session is kept apart from the page, as the runtime gives a reply once and keeps none, so
 * leaving the page of an action for a blob that its result links to would otherwise lose the result.
 */
export class ActionSession {
  readonly form: ActionForm;
  readonly #source: ActionSource;
  readonly #texts = new Map<string, string>();
  #state: ActionState | undefined;
  readonly #listeners = new Set<() => void>();

  constructor(source: ActionSource, form: ActionForm) {
    this.#source = source;
    this.form = form;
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
    this.#texts.set(field, text);
    this.#notify();
  }

  async perform(): Promise<void> {
    this.#setState({ kind: "performing" });
    try {
      const { result, commits } = await this.#source.performEncoded(requestOf(this.form, this.#texts));
      const resultPage = settled(readResultPage(this.#source, this.form, result));
      this.#setState({ kind: "performed", result, commits, resultPage });
    } catch (error) {
      this.#setState({ kind: "failed", error });
    }
  }

  readObjectsOf(schema: Link<SchemaObject>): Promise<LinkPage> {
    return this.#source.objectsOf(schema, 0, shownLinkLimit);
  }

  #setState(state: ActionState): void {
    this.#state = state;
    this.#notify();
  }

  #notify(): void {
    for (const onChange of this.#listeners) onChange();
  }
}

/** why: a runtime lists the same actions for as long as it runs, so the page reads their forms once. */
export class ActionSessions {
  readonly #source: ActionSource;
  #sessions: Promise<readonly ActionSession[]> | undefined;
  readonly #filledHistoryEntries = new Set<string>();

  constructor(source: ActionSource) {
    this.#source = source;
  }

  all(): Promise<readonly ActionSession[]> {
    this.#sessions ??= readActionForms(this.#source).then(
      (forms) => forms.map((form) => new ActionSession(this.#source, form)),
      (error) => {
        this.#sessions = undefined;
        throw error;
      },
    );
    return this.#sessions;
  }

  /** must: give a `historyEntry` that tells the entry of the browser history at `place` from every other entry. */
  async enter({ action, filledField }: ActionPlace, historyEntry: string): Promise<ActionSession | undefined> {
    const session = (await this.all()).find(({ form }) => form.request.link === action);
    if (filledField !== undefined && !this.#filledHistoryEntries.has(historyEntry)) {
      this.#filledHistoryEntries.add(historyEntry);
      session?.setText(filledField.name, filledField.link);
    }
    return session;
  }
}
