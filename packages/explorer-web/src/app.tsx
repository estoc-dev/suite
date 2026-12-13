import { createMemo, createSignal, Errored, For, isPending, Loading, Match, onSettled, Switch } from "solid-js";
import type { ActionSource } from "./action-page.ts";
import { ActionSessions } from "./action-sessions.ts";
import { ActionView } from "./action-view.tsx";
import { ActionsView } from "./actions-view.tsx";
import { BlobView } from "./blob-view.tsx";
import type { LinkSource } from "./link-page.ts";
import { LinksView } from "./links-view.tsx";
import type { Source } from "./list-page.ts";
import { ListView } from "./list-view.tsx";
import { actionsPlace, fragmentOf, placeIn, schemasPlace } from "./place.ts";
import { messageOf } from "./text.ts";

const failureView = (error: () => unknown) => (
  <p class="problem" role="alert">
    {messageOf(error())}
  </p>
);

function PlaceReadiness(props: { onReady: () => void }): null {
  onSettled(() => props.onReady());
  return null;
}

interface Visit {
  readonly fragment: string;
  readonly historyEntry: string;
}

// why: read from `location` and the current entry, as the browser has changed both by the time it runs
// what a navigation was intercepted with.
function currentVisit(): Visit {
  const entry = navigation.currentEntry;
  if (entry === null) throw new Error("the page is at no entry of the history of a tab");
  return { fragment: location.hash, historyEntry: entry.id };
}

export function App(props: { source: Source & ActionSource & LinkSource }) {
  const sessions = new ActionSessions(props.source);
  const [visit, setVisit] = createSignal(currentVisit());
  let showFirstPlace = () => {};
  const firstPlace = new Promise<void>((resolve) => {
    showFirstPlace = resolve;
  });
  onSettled(() => {
    // why: the browser applies the scroll of an entry of its history once the promise of the handler
    // resolves, so the place has to be in the document by then, with its height. The page settles
    // when a place is read and shown, but before the first one it settles on the fallback: inside
    // `Loading`, `PlaceReadiness` is held back until that place is shown.
    const show = (event: NavigateEvent) => {
      // why: not `hashChange`, which is false of a navigation to the address the page is already at.
      if (!event.destination.sameDocument) return;
      event.intercept({
        handler: async () => {
          setVisit(currentVisit());
          await new Promise<void>((resolve) => onSettled(() => resolve()));
          await firstPlace;
        },
      });
    };
    navigation.addEventListener("navigate", show);
    return () => navigation.removeEventListener("navigate", show);
  });
  // why: a memo of the fragment alone, so a navigation to the address the page is at reads no place again.
  const fragment = createMemo(() => visit().fragment);
  const place = createMemo(() => placeIn(fragment()));
  const lists = createMemo(() => props.source.lists());
  const shownBlob = createMemo(() => {
    const currentPlace = place();
    return currentPlace !== undefined && "blob" in currentPlace ? currentPlace.blob : undefined;
  });
  const listPlace = createMemo(() => {
    const currentPlace = place();
    return currentPlace !== undefined && "list" in currentPlace ? currentPlace : undefined;
  });
  const linksPlace = createMemo(() => {
    const currentPlace = place();
    return currentPlace !== undefined &&
      ("objectsOf" in currentPlace || "sourcesOf" in currentPlace || "schemas" in currentPlace)
      ? currentPlace
      : undefined;
  });
  const isAtSchemas = createMemo(() => {
    const currentPlace = place();
    return currentPlace !== undefined && "schemas" in currentPlace;
  });
  const actionPlace = createMemo(() => {
    const currentPlace = place();
    return currentPlace !== undefined && "action" in currentPlace ? currentPlace : undefined;
  });
  const shownList = createMemo(() => {
    if (place() === undefined) return lists()[0];
    const name = listPlace()?.list;
    return lists().find((list) => list.name === name);
  });
  return (
    <Loading
      fallback={
        <main>
          <p class="note">Reading the store.</p>
        </main>
      }
    >
      <PlaceReadiness onReady={showFirstPlace} />
      <Errored fallback={failureView}>
        <header>
          <span class="brand">Explorer</span>
          <nav>
            <For each={lists()}>
              {(list) => (
                <a
                  class="link"
                  href={fragmentOf({ list: list.name })}
                  aria-current={list === shownList() ? "page" : undefined}
                >
                  {list.name}
                </a>
              )}
            </For>
            <a class="link" href={fragmentOf(schemasPlace)} aria-current={isAtSchemas() ? "page" : undefined}>
              Schemas
            </a>
            <a
              class="link"
              href={fragmentOf(actionsPlace)}
              aria-current={place() === actionsPlace ? "page" : undefined}
            >
              Actions
            </a>
          </nav>
        </header>
        <main class={{ pending: isPending(() => place()) }}>
          <Errored fallback={failureView}>
            <Switch fallback={<p class="note">The runtime gives no list of that name.</p>}>
              <Match when={shownBlob()}>
                {(blob) => <BlobView source={props.source} sessions={sessions} link={blob()} />}
              </Match>
              <Match when={actionPlace()}>
                {(place) => <ActionView sessions={sessions} place={place()} historyEntry={visit().historyEntry} />}
              </Match>
              <Match when={place() === actionsPlace}>
                <ActionsView sessions={sessions} />
              </Match>
              <Match when={linksPlace()}>{(place) => <LinksView source={props.source} place={place()} />}</Match>
              <Match when={shownList()}>
                {(list) => (
                  <ListView
                    source={props.source}
                    list={list()}
                    from={listPlace()?.from}
                    blobCount={listPlace()?.blobCount}
                  />
                )}
              </Match>
            </Switch>
          </Errored>
        </main>
      </Errored>
    </Loading>
  );
}
