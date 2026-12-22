import { LinkView, messageOf, RenderingView } from "@estoc/inspector";
import type { Link } from "@estoc/object";
import type { TakingField } from "./action-page.ts";
import type { LinksAtRevision } from "./link-page.ts";
import { remainingLinksView } from "./links-view.tsx";
import { fragmentOf } from "./place.ts";
import type { BlobReading } from "./place-reading.ts";

const problemView = (error: unknown) => <p className="problem">{messageOf(error)}</p>;

function TakingActionsView({
  fields,
  object,
}: {
  fields: PromiseSettledResult<readonly TakingField[]>;
  object: Link<unknown>;
}) {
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

function LinkedFromView({ sources, link }: { sources: PromiseSettledResult<LinksAtRevision>; link: Link<unknown> }) {
  if (sources.status === "rejected") return problemView(sources.reason);
  if (sources.value.links.length === 0) return <p className="note">Nothing the store holds links to it.</p>;
  return (
    <>
      <ul className="items sources">
        {sources.value.links.map((source) => (
          <li key={source}>
            <LinkView link={source} />
          </li>
        ))}
      </ul>
      {remainingLinksView(sources.value, { sourcesOf: link })}
    </>
  );
}

export function BlobView({ reading: { link, rendering, sources, takingFields } }: { reading: BlobReading }) {
  return (
    <>
      <h1>Blob</h1>
      <section className="card">
        <RenderingView rendering={rendering} />
      </section>
      {takingFields !== undefined && <TakingActionsView fields={takingFields} object={link} />}
      <h2>Linked from</h2>
      <section className="card">
        <LinkedFromView sources={sources} link={link} />
      </section>
    </>
  );
}
