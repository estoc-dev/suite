import { type Link, type SchemaObject, typeNameOf } from "@estoc/object";
import { type ChangeEvent, type ReactNode, Suspense, use, useCallback, useSyncExternalStore } from "react";
import { entryOf, type FormField } from "./action-page.ts";
import type { ActionSession } from "./action-sessions.ts";
import type { BlobPage } from "./blob-page.ts";
import { blobPageView } from "./blob-view.tsx";
import { remainingLinksView } from "./links-view.tsx";
import type { ActionReading, Candidates } from "./place-reading.ts";
import { messageOf } from "./text.ts";
import { linkView } from "./value-view.tsx";

function useSessionValue<T>(session: ActionSession, read: (session: ActionSession) => T): T {
  const subscribe = useCallback((onChange: () => void) => session.subscribe(onChange), [session]);
  return useSyncExternalStore(subscribe, () => read(session));
}

const schemaView = ({ title, link }: SchemaObject): ReactNode => (
  <>
    <span className="title">{title}</span> {linkView(link)}
  </>
);

function CandidatesView({
  session,
  name,
  candidates: { target, objects: reading },
  isAdded,
}: {
  session: ActionSession;
  name: string;
  candidates: Candidates;
  isAdded: boolean;
}) {
  const objects = use(reading);
  if (objects.status === "rejected") return <span className="problem">{messageOf(objects.reason)}</span>;
  if (objects.value.links.length === 0)
    return <span className="muted">The store holds no object that fits {target.title}.</span>;
  const take = (object: Link<unknown>) => {
    const fieldText = session.textOf(name).trim();
    session.setText(name, isAdded && fieldText !== "" ? `${fieldText}\n${object}` : object);
  };
  return (
    <>
      <ul className="items candidates">
        {objects.value.links.map((object) => (
          <li key={object}>
            <button type="button" className="quiet" onClick={() => take(object)}>
              {isAdded ? "Add" : "Use"}
            </button>
            {linkView(object)}
          </li>
        ))}
      </ul>
      {remainingLinksView(objects.value, { objectsOf: target.link })}
    </>
  );
}

function InputView({
  session,
  formField: { name, field },
  candidates,
}: {
  session: ActionSession;
  formField: FormField;
  candidates: Candidates | undefined;
}) {
  const text = useSessionValue(session, (current) => current.textOf(name));
  const entry = entryOf(field);
  if (entry === undefined) return <span className="muted">The page has no input for this type.</span>;
  const keep = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    session.setText(name, event.currentTarget.value);
  return (
    <>
      {entry === "links" ? (
        <>
          <textarea className="mono" aria-label={name} rows={3} spellCheck={false} value={text} onChange={keep} />
          <span className="muted">Separate links with spaces or new lines.</span>
        </>
      ) : (
        <input
          className="mono"
          type="text"
          aria-label={name}
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={keep}
        />
      )}
      {candidates !== undefined && (
        <Suspense fallback={<span className="muted">Reading the objects held.</span>}>
          <CandidatesView session={session} name={name} candidates={candidates} isAdded={entry === "links"} />
        </Suspense>
      )}
    </>
  );
}

function ResultView({ reading }: { reading: Promise<PromiseSettledResult<BlobPage>> }) {
  const page = use(reading);
  return page.status === "rejected" ? <p className="problem">{messageOf(page.reason)}</p> : blobPageView(page.value);
}

export function ActionView({ reading: { session, candidatesByField } }: { reading: ActionReading }) {
  const { form } = session;
  const state = useSessionValue(session, (current) => current.state);
  return (
    <>
      <h1>{form.request.title}</h1>
      <form
        className="card"
        onSubmit={(event) => {
          event.preventDefault();
          void session.perform();
        }}
      >
        <dl className="head">
          <dt>Request</dt>
          <dd>{schemaView(form.request)}</dd>
          <dt>Result</dt>
          <dd>{schemaView(form.result)}</dd>
        </dl>
        {form.fields.length > 0 && (
          <table className="fields">
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
                <th>Type</th>
              </tr>
            </thead>
            <tbody>
              {form.fields.map((formField) => (
                <tr key={formField.name}>
                  <td>
                    <span className="mono name">{formField.name}</span>
                  </td>
                  <td className="entry">
                    <InputView
                      session={session}
                      formField={formField}
                      candidates={candidatesByField.get(formField.name)}
                    />
                  </td>
                  <td>
                    <span className="mono">{typeNameOf(formField.field)}</span>
                    {formField.field.optional === true && <span className="muted"> · optional</span>}
                    {formField.target !== undefined && (
                      <>
                        <span className="muted"> · to </span>
                        <a className="link" href={`#${formField.target.link}`} title={formField.target.link}>
                          {formField.target.title}
                        </a>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="perform">
          <button type="submit" disabled={state?.kind === "performing"}>
            Perform
          </button>
          {state?.kind === "performing" && <span className="muted">The runtime is performing it.</span>}
        </p>
      </form>
      {state?.kind === "failed" && (
        <p className="problem" role="alert">
          {messageOf(state.error)}
        </p>
      )}
      {state?.kind === "performed" && (
        <>
          <h2>Result</h2>
          <section className="card">
            <Suspense fallback={<p className="note">Reading the result.</p>}>
              <ResultView reading={state.resultPage} />
            </Suspense>
          </section>
          <h2>Commits</h2>
          <section className="card">
            {state.commits.length > 0 ? (
              <ul className="items commits">
                {state.commits.map((commit) => (
                  <li key={commit}>{linkView(commit)}</li>
                ))}
              </ul>
            ) : (
              <p className="note">The action committed nothing.</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
