import { AbsentBlob } from "@estoc/object";
import { createContext, use, useLayoutEffect, useState } from "react";
import type { PageReading, PageRendering } from "./renderer.ts";
import { settleReading } from "./settle-reading.ts";
import { messageOf } from "./text.ts";
import { linkView } from "./value-view.tsx";

export const ReadingListener = createContext<(isRead: Promise<void>) => () => void>(() => () => {});

function UnreadView({ name, error }: { name: string; error: unknown }) {
  return (
    <div className="reading">
      <p className="band">Not read by this page as {name}</p>
      <p className="problem">{messageOf(error)}</p>
    </div>
  );
}

function ReadView({ reading: { renderer, value } }: { reading: PageReading & { kind: "read" } }) {
  // why: viewed once and kept, as each view of a value that the page leaves to a frame opens a frame of its own.
  const [{ view, isRead }] = useState(() => renderer.viewOf(value));
  const listenToReading = use(ReadingListener);
  const [frameReading, setFrameReading] = useState<PromiseSettledResult<void>>();
  // why: a layout effect, so what holds the view is told of the reading in the commit of the view, before its own
  // layout effects run.
  useLayoutEffect(() => {
    if (isRead === undefined) return;
    void settleReading(isRead).then(setFrameReading);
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

export function ReadingView({ reading }: { reading: PageReading }) {
  return reading.kind === "read" ? (
    <ReadView reading={reading} />
  ) : (
    <UnreadView name={reading.renderer.name} error={reading.error} />
  );
}

export function EmbeddedView({ rendering: { link, inspection, reading } }: { rendering: PageRendering }) {
  if (reading !== undefined) return <ReadingView reading={reading} />;
  return (
    <div className="reading">
      <p className="band">Not read by this page</p>
      <p className="note">
        {inspection instanceof AbsentBlob ? <>The runtime gives no blob for {linkView(link)}.</> : linkView(link)}
      </p>
    </div>
  );
}
