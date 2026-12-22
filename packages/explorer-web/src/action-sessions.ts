import { type Rendering, readRendering } from "@estoc/inspector";
import type { Link, SchemaObject, TaggedObject } from "@estoc/object";
import { type ActionForm, type ActionSource, readActionForms, readRequestOf } from "./action-page.ts";
import { type LinksAtRevision, shownLinkLimit } from "./link-page.ts";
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
  readonly form: ActionForm;
  readonly #source: ActionSource;
  #texts: ReadonlyMap<string, string> = new Map();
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
    this.#texts = new Map(this.#texts).set(field, text);
    this.#notify();
  }

  async perform(): Promise<void> {
    const texts = this.#texts;
    this.#setState({ kind: "performing" });
    try {
      const { result, commits } = await this.#source.performEncoded(
        await readRequestOf(this.form, texts, this.#source),
      );
      const resultRendering = settleReading(readRendering(result));
      this.#setState({ kind: "performed", result, commits, resultRendering });
    } catch (error) {
      this.#setState({ kind: "failed", error });
    }
  }

  async readObjectsOf(schema: SchemaObject): Promise<LinksAtRevision> {
    const snapshot = await this.#source.snapshot();
    return { ...(await snapshot.objectsOf(schema, 0, shownLinkLimit)), revision: snapshot.revision };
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
  readonly #filledHistoryEntries = new Set<HistoryEntryID>();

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

  async enter({ action, filledField }: ActionPlace, historyEntry: HistoryEntryID): Promise<ActionSession | undefined> {
    const session = (await this.all()).find(({ form }) => form.request.link === action);
    if (filledField !== undefined && !this.#filledHistoryEntries.has(historyEntry)) {
      this.#filledHistoryEntries.add(historyEntry);
      session?.setText(filledField.name, filledField.link);
    }
    return session;
  }
}
