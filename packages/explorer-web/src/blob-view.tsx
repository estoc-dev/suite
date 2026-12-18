import type { LinkPage } from "@estoc/app";
import { isObjectInspection, textOf } from "@estoc/inspector";
import { AbsentBlob, type Link, MalformedObject } from "@estoc/object";
import { type ReactNode, Suspense, use } from "react";
import type { TakingField } from "./action-page.ts";
import type { BlobPage } from "./blob-page.ts";
import { remainingLinksView } from "./links-view.tsx";
import { objectView } from "./object-view.tsx";
import { fragmentOf } from "./place.ts";
import type { BlobReading } from "./place-reading.ts";
import { hexOf, messageOf, quantityOf } from "./text.ts";
import { linkView } from "./value-view.tsx";

export function blobPageView({ inspection, reading }: BlobPage): ReactNode {
  if (isObjectInspection(inspection)) return objectView(inspection, reading);
  if (inspection instanceof AbsentBlob)
    return (
      <>
        <dl className="head">
          <dt>Link</dt>
          <dd className="mono">{inspection.link}</dd>
        </dl>
        <p className="note">The runtime gives no blob for it.</p>
      </>
    );
  const isMalformed = inspection instanceof MalformedObject;
  const { link, bytes } = isMalformed ? inspection.blob : inspection;
  const text = textOf(bytes);
  return (
    <>
      <dl className="head">
        <dt>Link</dt>
        <dd className="mono">{link}</dd>
        <dt>Size</dt>
        <dd>{quantityOf(bytes.length, "byte", "bytes")}</dd>
      </dl>
      {isMalformed ? (
        <p className="problem">Starts as an object of the Estoc Object Format, and is not one: {inspection.reason}.</p>
      ) : (
        <p className="note">Not an object of the Estoc Object Format: bytes, which link to nothing.</p>
      )}
      {bytes.length > 0 &&
        (text === undefined ? (
          <p className="mono bytes dump">{hexOf(bytes)}</p>
        ) : (
          <p className="mono string dump">{text}</p>
        ))}
    </>
  );
}

const problemView = (error: unknown) => <p className="problem">{messageOf(error)}</p>;

function TakingActionsView({
  reading,
  object,
}: {
  reading: Promise<PromiseSettledResult<readonly TakingField[]>>;
  object: Link<unknown>;
}) {
  const fields = use(reading);
  if (fields.status === "rejected") return problemView(fields.reason);
  if (fields.value.length === 0) return null;
  return (
    <>
      <h2>Actions</h2>
      <section className="card">
        <table>
          <thead>
            <tr>
              <th>Action</th>
              <th>Field</th>
            </tr>
          </thead>
          <tbody>
            {fields.value.map(({ form, field }) => (
              <tr key={`${form.request.link} ${field.name}`}>
                <td>
                  <a
                    className="link"
                    href={fragmentOf({ action: form.request.link, filledField: { name: field.name, link: object } })}
                  >
                    {form.request.title}
                  </a>
                </td>
                <td>
                  <span className="mono name">{field.name}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function LinkedFromView({ reading, link }: { reading: Promise<PromiseSettledResult<LinkPage>>; link: Link<unknown> }) {
  const sources = use(reading);
  if (sources.status === "rejected") return problemView(sources.reason);
  if (sources.value.links.length === 0) return <p className="note">Nothing the store holds links to it.</p>;
  return (
    <>
      <ul className="items sources">
        {sources.value.links.map((source) => (
          <li key={source}>{linkView(source)}</li>
        ))}
      </ul>
      {remainingLinksView(sources.value, { sourcesOf: link })}
    </>
  );
}

export function BlobView({ reading: { link, page, sources, takingFields } }: { reading: BlobReading }) {
  return (
    <>
      <h1>Blob</h1>
      <section className="card">{blobPageView(page)}</section>
      {takingFields !== undefined && (
        <Suspense>
          <TakingActionsView reading={takingFields} object={link} />
        </Suspense>
      )}
      <h2>Linked from</h2>
      <section className="card">
        <Suspense fallback={<p className="note">Reading what links to it.</p>}>
          <LinkedFromView reading={sources} link={link} />
        </Suspense>
      </section>
    </>
  );
}
