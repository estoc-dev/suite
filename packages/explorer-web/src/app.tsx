import type { ListDescription } from "@estoc/app";
import { InspectorPageContext, messageOf, ReadingListener } from "@estoc/inspector";
import {
  Fragment,
  type ReactNode,
  Suspense,
  use,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { ActionSource } from "./action-page.ts";
import { ActionSessions } from "./action-sessions.ts";
import { ActionView } from "./action-view.tsx";
import { ActionsView } from "./actions-view.tsx";
import { BlobView } from "./blob-view.tsx";
import { composeInspectorPage } from "./inspector-page.ts";
import { LinksView } from "./links-view.tsx";
import { ListView } from "./list-view.tsx";
import { actionsPlace, fragmentOf, type HistoryEntryID, type Place, placeIn, schemasPlace } from "./place.ts";
import { findShownList, PlaceReader, type PlaceSource, type ShownPlace } from "./place-reading.ts";

export type ExplorerSource = PlaceSource & ActionSource;

const failureView = (error: unknown): ReactNode => (
  <p className="problem" role="alert">
    {messageOf(error)}
  </p>
);

interface Position {
  readonly fragment: string;
  readonly place: Place | undefined;
  readonly historyEntry: HistoryEntryID;
}

interface Visit {
  readonly fragment: string;
  readonly place: Place | undefined;
  readonly reading: Promise<PromiseSettledResult<ShownPlace>>;
}

// why: read from `location` and the current entry, as the browser has changed both by the time it runs
// what a navigation was intercepted with.
function currentPosition(): Position {
  const entry = navigation.currentEntry;
  if (entry === null) throw new Error("the page is at no entry of the history of a tab");
  const fragment = location.hash;
  return { fragment, place: placeIn(fragment), historyEntry: entry.id };
}

function enterPosition(sessions: ActionSessions, { place, historyEntry }: Position): void {
  if (place !== undefined && "action" in place) sessions.enter(place, historyEntry);
}

function readVisit(reader: PlaceReader, { fragment, place }: Position, previous?: Visit): Visit {
  return { fragment, place, reading: previous?.fragment === fragment ? previous.reading : reader.read(place) };
}

function placeView(shownPlace: ShownPlace, sessions: ActionSessions): ReactNode {
  switch (shownPlace.kind) {
    case "list":
      return <ListView list={shownPlace.list} page={shownPlace.page} />;
    case "unlisted":
      return <p className="note">The runtime gives no list of that name.</p>;
    case "links":
      return <LinksView place={shownPlace.place} page={shownPlace.page} />;
    case "blob":
      return <BlobView reading={shownPlace.blob} />;
    case "actions":
      return <ActionsView forms={shownPlace.forms} />;
    case "action":
      return shownPlace.action === undefined ? (
        <p className="note">The runtime lists no action that takes a request written to that schema.</p>
      ) : (
        <ActionView reading={shownPlace.action} session={sessions.sessionOf(shownPlace.action.form.request.link)} />
      );
  }
}

// why: the browser applies the scroll of an entry of its history once the promise of the handler resolves, so
// the place has to be in the document by then, with its height. A layout effect runs once the place is
// committed, which it is not while the fallback is shown in its stead, and after the layout effects of the place.
function VisitShown({
  visit,
  onShow,
  children,
}: {
  visit: Visit;
  onShow: (visit: Visit) => void;
  children: ReactNode;
}): ReactNode {
  useLayoutEffect(() => onShow(visit), [visit, onShow]);
  return children;
}

function Explorer({
  lists: listsReading,
  sessions,
  visit,
  isPending,
}: {
  lists: Promise<PromiseSettledResult<readonly ListDescription[]>>;
  sessions: ActionSessions;
  visit: Visit;
  isPending: boolean;
}) {
  const lists = use(listsReading);
  const placeResult = use(visit.reading);
  const { place } = visit;
  return (
    <>
      <header>
        <span className="brand">Explorer</span>
        {isPending && (
          <p className="status" role="status">
            Reading the store.
          </p>
        )}
      </header>
      <nav className="places">
        {lists.status === "rejected"
          ? failureView(lists.reason)
          : lists.value.map((list) => (
              <a
                key={list.name}
                className="link"
                href={fragmentOf({ list: list.name })}
                aria-current={list === findShownList(lists.value, place) ? "page" : undefined}
              >
                {list.name}
              </a>
            ))}
        <a
          className="link"
          href={fragmentOf(schemasPlace)}
          aria-current={place !== undefined && "schemas" in place ? "page" : undefined}
        >
          Schemas
        </a>
        <a className="link" href={fragmentOf(actionsPlace)} aria-current={place === actionsPlace ? "page" : undefined}>
          Actions
        </a>
      </nav>
      <main>
        {placeResult.status === "rejected" ? (
          failureView(placeResult.reason)
        ) : (
          // why: keyed by the address, so what a place shows apart from it starts anew for another place and says
          // that it is being read, where a transition would wait for it with the place before still shown.
          <Fragment key={visit.fragment}>{placeView(placeResult.value, sessions)}</Fragment>
        )}
      </main>
    </>
  );
}

function App({ source }: { source: ExplorerSource }) {
  const [sessions] = useState(() => new ActionSessions(source));
  const [reader] = useState(() => new PlaceReader(source));
  const [visit, setVisit] = useState(() => {
    const position = currentPosition();
    enterPosition(sessions, position);
    return readVisit(reader, position);
  });
  const [isPending, startTransition] = useTransition();
  // why: a visit is read after the one that was asked for last, which the page may not show yet.
  const lastVisit = useRef(visit);
  const pendingVisits = useRef<{ readonly visit: Visit; readonly settle: () => void }[]>([]);
  // why: a reading is held for as long as its view is in the page, and not taken by the visit that commits the view,
  // as a later visit to the place shown keeps the view while its frame may still be reading.
  const readingsOfPlace = useRef(new Set<Promise<void>>());
  const listenToReading = useCallback((isRead: Promise<void>) => {
    readingsOfPlace.current.add(isRead);
    return () => {
      readingsOfPlace.current.delete(isRead);
    };
  }, []);
  const settleVisitsThrough = useCallback((shownVisit: Visit) => {
    void Promise.allSettled(readingsOfPlace.current).then(() => {
      const index = pendingVisits.current.findIndex((pendingVisit) => pendingVisit.visit === shownVisit);
      for (const pendingVisit of pendingVisits.current.splice(0, index + 1)) pendingVisit.settle();
    });
  }, []);
  // why: a layout effect, which React runs as it commits the page, where it may run a passive one once the browser
  // has made a navigation that the page then misses.
  useLayoutEffect(() => {
    const show = (event: NavigateEvent) => {
      // why: not `hashChange`, which is false of a navigation to the address the page is already at.
      if (!event.destination.sameDocument) return;
      event.intercept({
        handler: () => {
          const position = currentPosition();
          enterPosition(sessions, position);
          const next = readVisit(reader, position, lastVisit.current);
          lastVisit.current = next;
          const displayCompletion = new Promise<void>((settle) => pendingVisits.current.push({ visit: next, settle }));
          // why: in a transition the page keeps the place it shows until the next one is read, where the fallback
          // would take its place.
          startTransition(() => setVisit(next));
          return displayCompletion;
        },
      });
    };
    navigation.addEventListener("navigate", show);
    return () => navigation.removeEventListener("navigate", show);
  }, [reader, sessions]);
  return (
    <Suspense
      fallback={
        <main>
          <p className="note">Reading the store.</p>
        </main>
      }
    >
      <ReadingListener value={listenToReading}>
        <VisitShown visit={visit} onShow={settleVisitsThrough}>
          <Explorer lists={reader.lists} sessions={sessions} visit={visit} isPending={isPending} />
        </VisitShown>
      </ReadingListener>
    </Suspense>
  );
}

// why: committed at once, so the page reads where it is and listens for navigations in one task, where React would
// commit it in a later one, and a navigation the browser made before then would leave the page at a place the address
// does not name.
export function showApp(container: Element, source: ExplorerSource, frameScript: string): Root {
  const root = createRoot(container);
  flushSync(() =>
    root.render(
      <InspectorPageContext value={composeInspectorPage(frameScript)}>
        <App source={source} />
      </InspectorPageContext>,
    ),
  );
  return root;
}
