import type { JSX } from "@solidjs/web";
import { createMemo, For, Show } from "solid-js";
import { type LinkSetPage, type LinkSource, readLinkSetPage } from "./link-page.ts";
import { fragmentOf, type LinkSet, type LinksPlace } from "./place.ts";
import { quantityOf } from "./text.ts";
import { linkView } from "./value-view.tsx";

export function remainingLinksView(
  { links, linkCount, blobCount }: Pick<LinkSetPage, "links" | "linkCount" | "blobCount">,
  set: LinkSet,
): JSX.Element {
  return (
    linkCount > links.length && (
      <p class="note remaining">
        The first {links.length} of{" "}
        <a class="link" href={fragmentOf({ ...set, blobCount })}>
          {quantityOf(linkCount, "object", "objects")}
        </a>
        .
      </p>
    )
  );
}

export function LinksView(props: { source: LinkSource; place: LinksPlace }) {
  const page = createMemo(() => readLinkSetPage(props.source, props.place, props.place.from, props.place.blobCount));
  const placeAt = (from: number | undefined): LinksPlace | undefined =>
    from === undefined ? undefined : { ...props.place, from, blobCount: page().blobCount };
  return (
    <>
      <h1>{"objectsOf" in props.place ? "Objects" : "sourcesOf" in props.place ? "Linked from" : "Schemas"}</h1>
      <p class="note">
        {"objectsOf" in props.place ? (
          <>The objects the store holds that fit {linkView(props.place.objectsOf)}.</>
        ) : "sourcesOf" in props.place ? (
          <>The objects the store holds that link to {linkView(props.place.sourcesOf)}.</>
        ) : (
          <>The objects the store holds whose kind is the schema root.</>
        )}{" "}
        Read from every blob the store holds, so one may be an object that a stranger sent.
      </p>
      <section class="card">
        <Show when={page().links.length > 0} fallback={<p class="note">The page has no objects.</p>}>
          <ul class="items sources">
            <For each={page().links}>{(link) => <li>{linkView(link)}</li>}</For>
          </ul>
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
          <Show when={page().links.length > 0} fallback={quantityOf(page().linkCount, "object", "objects")}>
            Objects {page().start + 1} to {page().start + page().links.length} of{" "}
            {page().linkCount.toLocaleString("en")}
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
