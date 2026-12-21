import { createContext, use, useLayoutEffect, useState } from "react";
import type { Reading, Renderer } from "./renderer.ts";
import { messageOf } from "./text.ts";

export const ReadingListener = createContext<(isRead: Promise<void>) => () => void>(() => () => {});

function UnreadView({ name, error }: { name: string; error: unknown }) {
  return (
    <div className="reading">
      <p className="band">Not read by this page as {name}</p>
      <p className="problem">{messageOf(error)}</p>
    </div>
  );
}

function ReadView<T>({ renderer, value }: { renderer: Renderer<T>; value: T }) {
  // why: viewed once and kept, as each view of a value that the page leaves to a frame opens a frame of its own.
  const [{ view, isRead }] = useState(() => renderer.viewOf(value));
  const listenToReading = use(ReadingListener);
  const [frameReading, setFrameReading] = useState<PromiseSettledResult<void>>();
  // why: a layout effect, so what holds the view is told of the reading in the commit of the view, before its own
  // layout effects run.
  useLayoutEffect(() => {
    if (isRead === undefined) return;
    void Promise.allSettled([isRead]).then(([settledReading]) => setFrameReading(settledReading));
    return listenToReading(isRead);
  }, [isRead, listenToReading]);
  if (frameReading?.status === "rejected") return <UnreadView name={renderer.name} error={frameReading.reason} />;
  const isBeingRead = isRead !== undefined && frameReading === undefined;
  return (
    <div className="reading">
      <p className="band">
        {isBeingRead ? "Being read" : "Read"} by this page as {renderer.name}
      </p>
      {view}
    </div>
  );
}

export function ReadingView({ reading }: { reading: Reading }) {
  // why: keyed by the reading and not by its object, as what an object embeds may be read in one reading of it and
  // not in another.
  return reading.kind === "read" ? (
    <ReadView key={reading.id} renderer={reading.renderer} value={reading.value} />
  ) : (
    <UnreadView name={reading.renderer.name} error={reading.error} />
  );
}
