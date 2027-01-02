import {
  type Client,
  CurrentReading,
  type Failure,
  type PageState,
  type ReadingState,
  Submission,
  selectLastValue,
} from "@estoc/app";
import { composeNote, type NoteVersionObject, noteVersionSchema } from "@estoc/notes";
import { notesList } from "@estoc/notes/app";
import { encodeObject } from "@estoc/object";
import { type ReactNode, useRef, useState, useSyncExternalStore } from "react";

export type NotesSource = Pick<Client, "snapshot" | "readHeadOtherThan" | "writeRoot">;

const useCurrent = <T,>(state: PageState<T>): T => useSyncExternalStore(state.subscribe, () => state.current);

const failureView = ({ error }: Failure): ReactNode => (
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
  const [submission] = useState(() => new Submission());
  const { isRunning, failure } = useCurrent(submission);
  const field = useRef<HTMLTextAreaElement>(null);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        // why: an event names the form only while it is dispatched.
        const form = event.currentTarget;
        // biome-ignore lint/style/noNonNullAssertion: the field is in the form that is submitted.
        const text = field.current!.value;
        void submission.run(async () => {
          await onSubmit(text);
          form.reset();
          onDone?.();
        });
      }}
    >
      {/* why: what is typed while the note is written would be lost as the form is emptied, so nothing is typed then. */}
      <fieldset disabled={isRunning}>
        <textarea ref={field} aria-label={label} rows={3} defaultValue={text} />
        <p className="foot">
          <button type="submit">{actionName}</button>
          {children}
        </p>
      </fieldset>
      {failure !== undefined && failureView(failure)}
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
  onReadAgain,
  onRevise,
}: {
  reading: ReadingState<readonly NoteVersionObject[]>;
  onReadAgain: () => void;
  onRevise: (version: NoteVersionObject, text: string) => Promise<void>;
}) {
  if (reading.kind === "unread") return <p className="note">Reading the notes.</p>;
  const lastEditedFirst = [...(selectLastValue(reading) ?? [])].reverse();
  return (
    <>
      {reading.kind === "failed" && (
        <>
          {failureView(reading.failure)}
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
                isRevisable={reading.kind === "read"}
                onRevise={(text) => onRevise(version, text)}
              />
            </li>
          ))}
        </ul>
      ) : (
        reading.kind === "read" && <p className="note">The store has no notes.</p>
      )}
    </>
  );
}

export function NotesView({ source }: { source: NotesSource }) {
  // why: the whole list is read, so a note stays on the page, with what is being typed for it, as others are written.
  const [reading] = useState(
    () => new CurrentReading(source, async (snapshot) => (await snapshot.pageOf(notesList, 0)).rows),
  );
  const write = async (version: NoteVersionObject): Promise<void> => {
    await reading.findAfter(
      () => source.writeRoot(version),
      (currentVersions) => currentVersions.find(({ link }) => link === version.link),
      "This store was asked to record what you wrote, and does not list it as the latest text of its note.",
    );
  };
  return (
    <main>
      <h1>Notes</h1>
      <section className="card">
        <TextForm
          label="New note"
          text=""
          actionName="Write"
          onSubmit={(text) => write(composeNote(text, Date.now()))}
        />
      </section>
      <NotesList
        reading={useCurrent(reading)}
        onReadAgain={() => void reading.readAgain()}
        onRevise={async (version, text) => {
          const note = await version.readLinkedBlob(version.data.note.link);
          await write(encodeObject(noteVersionSchema, { note, text, at: Date.now() }));
        }}
      />
    </main>
  );
}
