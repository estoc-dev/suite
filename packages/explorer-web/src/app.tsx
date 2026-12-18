import type { ListDescription } from "@estoc/app";
import {
  Fragment,
  type ReactNode,
  Suspense,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { ActionView } from "./action-view.tsx";
import { ActionsView } from "./actions-view.tsx";
import { BlobView } from "./blob-view.tsx";
import { LinksView } from "./links-view.tsx";
import { ListView } from "./list-view.tsx";
import { actionsPlace, fragmentOf, type Place, placeIn, schemasPlace } from "./place.ts";
import { findShownList, PlaceReader, type PlaceSource, type ShownPlace } from "./place-reading.ts";
import { messageOf } from "./text.ts";

const failureView = (error: unknown): ReactNode => (
  <p className="problem" role="alert">
    {messageOf(error)}
  </p>
);

interface Position {
  readonly fragment: string;
  readonly historyEntry: string;
}

interface Visit extends Position {
  readonly place: Place | undefined;
  readonly reading: Promise<PromiseSettledResult<ShownPlace>>;
}

// why: read from `location` and the current entry, as the browser has changed both by the time it runs
// what a navigation was intercepted with.
function currentPosition(): Position {
  const entry = navigation.currentEntry;
  if (entry === null) throw new Error("the page is at no entry of the history of a tab");
  return { fragment: location.hash, historyEntry: entry.id };
}

function readVisit(reader: PlaceReader, { fragment, historyEntry }: Position, previous?: Visit): Visit {
  const place = placeIn(fragment);
  // why: a navigation to the address the page is at reads no place again, apart from the place of an action, as
  // entering its form fills in the field that the address names once for each entry of the history.
  const isReadingKept =
    previous !== undefined && previous.fragment === fragment && !(place !== undefined && "action" in place);
  return {
    fragment,
    historyEntry,
    place,
    reading: isReadingKept ? previous.reading : reader.read(place, historyEntry),
  };
}

function placeView(shown: ShownPlace): ReactNode {
  switch (shown.kind) {
    case "list":
      return <ListView list={shown.list} page={shown.page} />;
    case "unlisted":
      return <p className="note">The runtime gives no list of that name.</p>;
    case "links":
      return <LinksView place={shown.place} page={shown.page} />;
    case "blob":
      return <BlobView reading={shown.blob} />;
    case "actions":
      return <ActionsView forms={shown.forms} />;
    case "action":
      return shown.action === undefined ? (
        <p className="note">The runtime lists no action that takes a request written to that schema.</p>
      ) : (
        <ActionView reading={shown.action} />
      );
  }
}

// why: the browser applies the scroll of an entry of its history once the promise of the handler resolves, so
// the place has to be in the document by then, with its height. A layout effect runs once the place is
// committed, which it is not while the fallback is shown in its stead.
function VisitShown({ visit, onShow }: { visit: Visit; onShow: (visit: Visit) => void }): null {
  useLayoutEffect(() => onShow(visit), [visit, onShow]);
  return null;
}

function Explorer({
  lists: listsReading,
  visit,
  isPending,
}: {
  lists: Promise<PromiseSettledResult<readonly ListDescription[]>>;
  visit: Visit;
  isPending: boolean;
}) {
  const lists = use(listsReading);
  if (lists.status === "rejected") return failureView(lists.reason);
  const shown = use(visit.reading);
  const { place } = visit;
  const shownList = findShownList(lists.value, place);
  return (
    <>
      <header>
        <span className="brand">Explorer</span>
        <nav>
          {lists.value.map((list) => (
            <a
              key={list.name}
              className="link"
              href={fragmentOf({ list: list.name })}
              aria-current={list === shownList ? "page" : undefined}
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
          <a
            className="link"
            href={fragmentOf(actionsPlace)}
            aria-current={place === actionsPlace ? "page" : undefined}
          >
            Actions
          </a>
        </nav>
      </header>
      <main className={isPending ? "pending" : undefined}>
        {shown.status === "rejected" ? (
          failureView(shown.reason)
        ) : (
          // why: keyed by the address, so what a place shows apart from it starts anew for another place and says
          // that it is being read, where a transition would wait for it with the place before still shown.
          <Fragment key={visit.fragment}>{placeView(shown.value)}</Fragment>
        )}
      </main>
    </>
  );
}

export function App({ source }: { source: PlaceSource }) {
  const [reader] = useState(() => new PlaceReader(source));
  const [visit, setVisit] = useState(() => readVisit(reader, currentPosition()));
  const [isPending, startTransition] = useTransition();
  // why: a visit is read after the one that was asked for last, which the page may not show yet.
  const lastVisit = useRef(visit);
  const unshownVisits = useRef<{ readonly visit: Visit; readonly settle: () => void }[]>([]);
  // why: a visit that a later one replaced before it was shown is settled with that later one.
  const settleVisitsThrough = useCallback((shownVisit: Visit) => {
    const index = unshownVisits.current.findIndex((unshown) => unshown.visit === shownVisit);
    for (const unshown of unshownVisits.current.splice(0, index + 1)) unshown.settle();
  }, []);
  useEffect(() => {
    const show = (event: NavigateEvent) => {
      // why: not `hashChange`, which is false of a navigation to the address the page is already at.
      if (!event.destination.sameDocument) return;
      event.intercept({
        handler: () => {
          const next = readVisit(reader, currentPosition(), lastVisit.current);
          lastVisit.current = next;
          const shown = new Promise<void>((settle) => unshownVisits.current.push({ visit: next, settle }));
          // why: in a transition the page keeps the place it shows until the next one is read, instead of
          // saying again that it reads the store.
          startTransition(() => setVisit(next));
          return shown;
        },
      });
    };
    navigation.addEventListener("navigate", show);
    return () => navigation.removeEventListener("navigate", show);
  }, [reader]);
  return (
    <Suspense
      fallback={
        <main>
          <p className="note">Reading the store.</p>
        </main>
      }
    >
      <VisitShown visit={visit} onShow={settleVisitsThrough} />
      <Explorer lists={reader.lists} visit={visit} isPending={isPending} />
    </Suspense>
  );
}
