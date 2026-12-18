import type { ActionForm } from "./action-page.ts";
import { fragmentOf } from "./place.ts";

export function ActionsView({ forms }: { forms: readonly ActionForm[] }) {
  return (
    <>
      <h1>Actions</h1>
      <p className="note">
        Performed by the runtime on its store. The runtime writes neither a request nor its result to the store.
      </p>
      <section className="card">
        {forms.length > 0 ? (
          <table>
            <thead>
              <tr>
                <th>Action</th>
                <th>Takes</th>
                <th>Gives</th>
              </tr>
            </thead>
            <tbody>
              {forms.map((form) => (
                <tr key={form.request.link}>
                  <td>
                    <a className="link" href={fragmentOf({ action: form.request.link })}>
                      {form.request.title}
                    </a>
                  </td>
                  <td className="mono">{form.fields.map(({ name }) => name).join(", ")}</td>
                  <td>{form.result.title}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="note">The runtime lists no action.</p>
        )}
      </section>
    </>
  );
}
