import type { Client } from "@estoc/app";
import { type NoteVersionObject, reviseNote, writeNote } from "@estoc/notes";
import { notesList } from "@estoc/notes/app";
import { type ReactNode, Suspense, startTransition, use, useCallback, useEffect, useRef, useState } from "react";

export type NotesSource = Pick<Client, "snapshot" | "perform">;

// why: the rows that were read before a reading failed are named apart from the rows of a reading, as the page may have
// stored a text since, and a revision that started from the earlier text would put that text back.
type NotesReading =
  | { readonly rows: readonly NoteVersionObject[] }
  | { readonly failure: { readonly error: unknown }; readonly earlierRows: readonly NoteVersionObject[] };

const shownRowsOf = (reading: NotesReading): readonly NoteVersionObject[] =>
  "rows" in reading ? reading.rows : reading.earlierRows;

// why: the whole list is read, so a note stays on the page, with what is being typed for it, as others are written.
// why: a reading that fails keeps the rows that were read before it, as an error that is thrown would take those
// rows, and the forms that are open in them, off the page.
async function readNotes(source: NotesSource, earlierRows: readonly NoteVersionObject[]): Promise<NotesReading> {
  try {
    const { rows } = await (await source.snapshot()).pageOf(notesList, 0);
    return { rows };
  } catch (error) {
    return { failure: { error }, earlierRows };
  }
}

// why: reading again settles once the list shows what was read, not once it is read, as a form that closed before
// that would show the note as it was before the action.
function useNotesReading(source: NotesSource): {
  readonly reading: Promise<NotesReading>;
  readAgain(): Promise<void>;
  settleReadingsThrough(shownReading: Promise<NotesReading>): void;
} {
  const [reading, setReading] = useState(() => readNotes(source, []));
  // why: a reading starts from the one that was started last, which the page may not show yet.
  const lastReading = useRef(reading);
  const pendingReadings = useRef<{ readonly reading: Promise<NotesReading>; readonly settle: () => void }[]>([]);
  // why: a reading that a later one replaced before it was shown is settled with that later one.
  const settleReadingsThrough = useCallback((shownReading: Promise<NotesReading>) => {
    const index = pendingReadings.current.findIndex((pending) => pending.reading === shownReading);
    for (const pending of pendingReadings.current.splice(0, index + 1)) pending.settle();
  }, []);
  return {
    reading,
    readAgain() {
      const next = lastReading.current.then((earlier) => readNotes(source, shownRowsOf(earlier)));
      lastReading.current = next;
      const display = new Promise<void>((settle) => pendingReadings.current.push({ reading: next, settle }));
      // why: in a transition the page keeps the notes it shows until the next reading is done, instead of
      // saying again that it reads them.
      startTransition(() => setReading(next));
      return display;
    },
    settleReadingsThrough,
  };
}

const failureView = (error: unknown): ReactNode => (
  <p className="problem" role="alert">
    {error instanceof Error ? error.message : String(error)}
  </p>
);

function TextForm({
  label,
  text,
  actionName,
  onSubmit,
  onDone,
  children,
}: {
  label: string;
  text: string;
  actionName: string;
  onSubmit: (text: string) => Promise<void>;
  onDone?: () => void;
  children?: ReactNode;
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown }>();
  const field = useRef<HTMLTextAreaElement>(null);
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        // why: an event names the form only while it is dispatched.
        const form = event.currentTarget;
        setIsSubmitting(true);
        // biome-ignore lint/style/noNonNullAssertion: the field is in the form that is submitted.
        const submissionFailure = await onSubmit(field.current!.value).then(
          () => undefined,
          (error: unknown) => ({ error }),
        );
        setFailure(submissionFailure);
        setIsSubmitting(false);
        if (submissionFailure !== undefined) return;
        form.reset();
        onDone?.();
      }}
    >
      {/* why: what is typed while the action runs would be lost as the form is emptied, so nothing is typed then. */}
      <fieldset disabled={isSubmitting}>
        <textarea ref={field} aria-label={label} rows={3} defaultValue={text} />
        <p className="foot">
          <button type="submit">{actionName}</button>
          {children}
        </p>
      </fieldset>
      {failure !== undefined && failureView(failure.error)}
    </form>
  );
}

function NoteView({
  version,
  isRevisable,
  onRevise,
}: {
  version: NoteVersionObject;
  isRevisable: boolean;
  onRevise: (text: string) => Promise<void>;
}) {
  const [isRevising, setIsRevising] = useState(false);
  if (isRevising)
    return (
      <TextForm
        label="Text of the note"
        text={version.data.text}
        actionName="Save"
        onSubmit={onRevise}
        onDone={() => setIsRevising(false)}
      >
        <button type="button" className="quiet" onClick={() => setIsRevising(false)}>
          Cancel
        </button>
      </TextForm>
    );
  const editedAt = new Date(version.data.at);
  return (
    <>
      <p className="text">{version.data.text}</p>
      <p className="foot">
        <time className="muted" dateTime={editedAt.toISOString()}>
          {editedAt.toLocaleString()}
        </time>
        {isRevisable && (
          <button type="button" className="quiet" onClick={() => setIsRevising(true)}>
            Revise
          </button>
        )}
      </p>
    </>
  );
}

function NotesList({
  reading,
  onShow,
  onReadAgain,
  onRevise,
}: {
  reading: Promise<NotesReading>;
  onShow: (reading: Promise<NotesReading>) => void;
  onReadAgain: () => void;
  onRevise: (version: NoteVersionObject, text: string) => Promise<void>;
}) {
  const shownReading = use(reading);
  // why: the list says when it shows a reading, as the view that holds the reading commits it while a list that
  // was not shown yet still waits for it.
  useEffect(() => {
    onShow(reading);
  }, [reading, onShow]);
  const failure = "failure" in shownReading ? shownReading.failure : undefined;
  const lastEditedFirst = [...shownRowsOf(shownReading)].reverse();
  return (
    <>
      {failure !== undefined && (
        <>
          {failureView(failure.error)}
          <p className="foot">
            <button type="button" className="quiet" onClick={onReadAgain}>
              Read again
            </button>
          </p>
        </>
      )}
      {lastEditedFirst.length > 0 ? (
        <ul className="notes">
          {lastEditedFirst.map((version) => (
            <li key={version.data.note.link} className="card">
              <NoteView
                version={version}
                isRevisable={failure === undefined}
                onRevise={(text) => onRevise(version, text)}
              />
            </li>
          ))}
        </ul>
      ) : (
        failure === undefined && <p className="note">The store has no notes.</p>
      )}
    </>
  );
}

export function NotesView({ source }: { source: NotesSource }) {
  const { reading, readAgain, settleReadingsThrough } = useNotesReading(source);

  async function readAfter(action: Promise<unknown>): Promise<void> {
    await action;
    await readAgain();
  }

  return (
    <main>
      <h1>Notes</h1>
      <section className="card">
        <TextForm
          label="New note"
          text=""
          actionName="Write"
          onSubmit={(text) => readAfter(source.perform(writeNote, { text }))}
        />
      </section>
      <Suspense fallback={<p className="note">Reading the notes.</p>}>
        <NotesList
          reading={reading}
          onShow={settleReadingsThrough}
          onReadAgain={() => void readAgain()}
          onRevise={(version, text) =>
            readAfter(
              version.readLinkedBlob(version.data.note.link).then((note) => source.perform(reviseNote, { note, text })),
            )
          }
        />
      </Suspense>
    </main>
  );
}
