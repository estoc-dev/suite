import { h } from "./dom.ts";
import type { DrawnFrames } from "./drawn-frames.ts";
import type { LinkView } from "./link-view.ts";
import type { Reading } from "./reading.ts";
import { messageOf } from "./text.ts";

const unreadParts = (name: string, error: unknown): HTMLElement[] => [
  h("p", { class: "band" }, `Not read by this page as ${name}`),
  h("p", { class: "problem" }, messageOf(error)),
];

export function readingView(reading: Reading, linkView: LinkView, frames: DrawnFrames): HTMLElement {
  const { name } = reading.as;
  if (reading.kind === "unread") return h("div", { class: "reading" }, unreadParts(name, reading.error));
  const { view: valueView, isRead } = reading.as.viewOf(reading.value, { linkView, frames });
  const readBand = `Read by this page as ${name}`;
  if (isRead === undefined) return h("div", { class: "reading" }, h("p", { class: "band" }, readBand), valueView);
  const band = h("p", { class: "band" }, `Being read by this page as ${name}`);
  const view = h("div", { class: "reading" }, band, valueView);
  void isRead.then(
    () => band.replaceChildren(readBand),
    (error: unknown) => view.replaceChildren(...unreadParts(name, error)),
  );
  return view;
}
