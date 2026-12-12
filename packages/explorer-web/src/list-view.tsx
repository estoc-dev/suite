import type { ListDescription } from "@estoc/app";
import { createMemo, For, Show } from "solid-js";
import { readListPage, readRowSchema, type Source } from "./list-page.ts";
import { fragmentOf, type ListPlace } from "./place.ts";
import { quantityOf } from "./text.ts";
import { valueView } from "./value-view.tsx";

function orderTold({ order }: ListDescription): string {
  const fields = order.map(({ field, isDescending }) => (isDescending ? `${field} (descending)` : field));
  return fields.length === 0 ? "Sorted by no field." : `Sorted by ${fields.join(", ")}.`;
}

export function ListView(props: {
  source: Source;
  list: ListDescription;
  from: number | undefined;
  blobCount: number | undefined;
}) {
  const rowSchema = createMemo(() => readRowSchema(props.source, props.list.rows.link));
  const page = createMemo(() => readListPage(props.source, props.list, rowSchema(), props.from, props.blobCount));
  const placeAt = (from: number | undefined): ListPlace | undefined =>
    from === undefined ? undefined : { list: props.list.name, from, blobCount: page().blobCount };
  return (
    <>
      <h1>{props.list.name}</h1>
      <p class="note">{orderTold(props.list)}</p>
      <section class="card">
        <Show when={page().rows.length > 0} fallback={<p class="note">The page has no rows.</p>}>
          <table>
            <thead>
              <tr>
                <For each={page().columns}>{(column) => <th data-type={column.field.type}>{column.name}</th>}</For>
              </tr>
            </thead>
            <tbody>
              <For each={page().rows}>
                {(row) => (
                  <tr>
                    <For each={page().columns}>
                      {(column, index) => (
                        <td data-type={column.field.type}>{valueView(row[index()], column.field)}</td>
                      )}
                    </For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>
      </section>
      <nav class="turns">
        <Show when={placeAt(page().previous)}>
          {(place) => (
            <a class="link" href={fragmentOf(place())}>
              Previous
            </a>
          )}
        </Show>
        <span class="muted">
          <Show when={page().rows.length > 0} fallback={quantityOf(page().rowCount, "row", "rows")}>
            Rows {page().start + 1} to {page().start + page().rows.length} of {page().rowCount.toLocaleString("en")}
          </Show>
        </span>
        <Show when={placeAt(page().next)}>
          {(place) => (
            <a class="link" href={fragmentOf(place())}>
              Next
            </a>
          )}
        </Show>
      </nav>
    </>
  );
}
