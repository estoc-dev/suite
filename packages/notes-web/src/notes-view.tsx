import type { Client } from "@estoc/app";
import { type NoteVersionObject, reviseNote, writeNote } from "@estoc/notes";
import { notesList } from "@estoc/notes/app";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Loading, Match, refresh, Show, Switch } from "solid-js";

export type NotesSource = Pick<Client, "rowsOf" | "perform">;

interface NotesReading {
  readonly rows?: readonly NoteVersionObject[];
  readonly failure?: { readonly error: unknown };
}

const failureView = (error: unknown): JSX.Element => (
  <p class="problem" role="alert">
    {error instanceof Error ? error.message : String(error)}
  </p>
);

function TextForm(props: {
  label: string;
  text: string;
  actionName: string;
  onSubmit: (text: string) => Promise<void>;
  onDone?: () => void;
  children?: JSX.Element;
}) {
  const [isSubmitting, setIsSubmitting] = createSignal(false);
  const [failure, setFailure] = createSignal<{ readonly error: unknown }>();
  let field!: HTMLTextAreaElement;
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        // why: an event names the form only while it is dispatched.
        const form = event.currentTarget;
        setIsSubmitting(true);
        const submissionFailure = await props.onSubmit(field.value).then(
          () => undefined,
          (error: unknown) => ({ error }),
        );
        setFailure(submissionFailure);
        setIsSubmitting(false);
        if (submissionFailure !== undefined) return;
        form.reset();
        props.onDone?.();
      }}
    >
      {/* why: what is typed while the action runs would be lost as the form is emptied, so nothing is typed then. */}
      <fieldset disabled={isSubmitting()}>
        <textarea ref={field} aria-label={props.label} rows="3" defaultValue={props.text} />
        <p class="foot">
          <button type="submit">{props.actionName}</button>
          {props.children}
        </p>
      </fieldset>
      <Show when={failure()}>{(shownFailure) => failureView(shownFailure().error)}</Show>
    </form>
  );
}

function NoteView(props: { version: NoteVersionObject; onRevise: (text: string) => Promise<void> }) {
  const [isRevising, setIsRevising] = createSignal(false);
  const editedAt = () => new Date(props.version.data.at);
  return (
    <Show
      when={isRevising()}
      fallback={
        <>
          <p class="text">{props.version.data.text}</p>
          <p class="foot">
            <time class="muted" datetime={editedAt().toISOString()}>
              {editedAt().toLocaleString()}
            </time>
            <button type="button" class="quiet" onClick={() => setIsRevising(true)}>
              Revise
            </button>
          </p>
        </>
      }
    >
      <TextForm
        label="Text of the note"
        text={props.version.data.text}
        actionName="Save"
        onSubmit={(text) => props.onRevise(text)}
        onDone={() => setIsRevising(false)}
      >
        <button type="button" class="quiet" onClick={() => setIsRevising(false)}>
          Cancel
        </button>
      </TextForm>
    </Show>
  );
}

export function NotesView(props: { source: NotesSource }) {
  // why: the whole list is read, so a note stays on the page, with what is being typed for it, as others are written.
  // A reading that fails is kept beside the rows read before it, as an error that is thrown would take those
  // rows off the page.
  const reading = createMemo<NotesReading>((earlier) =>
    props.source.rowsOf(notesList, 0).then(
      ({ rows }) => ({ rows }),
      (error: unknown) => ({ ...earlier, failure: { error } }),
    ),
  );
  const lastEditedFirst = createMemo(() => [...(reading().rows ?? [])].reverse());

  // why: a form that closed before the notes are read again would show the note as it was before the action.
  async function readAfter(action: Promise<unknown>): Promise<void> {
    await action;
    await refresh(reading);
  }

  return (
    <main>
      <h1>Notes</h1>
      <section class="card">
        <TextForm
          label="New note"
          text=""
          actionName="Write"
          onSubmit={(text) => readAfter(props.source.perform(writeNote, { text }))}
        />
      </section>
      <Loading fallback={<p class="note">Reading the notes.</p>}>
        <Show when={reading().failure}>{(failure) => failureView(failure().error)}</Show>
        <Switch>
          <Match when={lastEditedFirst().length > 0}>
            <ul class="notes">
              <For each={lastEditedFirst()} keyed={(version) => version.data.note.link}>
                {(version) => (
                  <li class="card">
                    <NoteView
                      version={version()}
                      onRevise={(text) =>
                        readAfter(props.source.perform(reviseNote, { note: version().data.note, text }))
                      }
                    />
                  </li>
                )}
              </For>
            </ul>
          </Match>
          <Match when={reading().rows !== undefined}>
            <p class="note">The store has no notes.</p>
          </Match>
        </Switch>
      </Loading>
    </main>
  );
}
