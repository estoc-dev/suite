import { AbsentBlob } from "@estoc/object";
import { h } from "./dom.ts";
import type { LinkView } from "./link-view.ts";
import type { PageReading, PageRendering, ReadingViews } from "./renderer.ts";
import { messageOf } from "./text.ts";

// why: a bundle can leave out a blob that its reader already holds, so a blob the reading lacks is not
// shown as a fault of the file.
function unreadView(error: unknown, linkView: LinkView): HTMLElement {
  return error instanceof AbsentBlob
    ? h("p", { class: "note" }, "No blob is given for ", linkView(error.link), ".")
    : h("p", { class: "problem" }, messageOf(error));
}

const unreadParts = (name: string, error: unknown, linkView: LinkView): HTMLElement[] => [
  h("p", { class: "band" }, `Not read by this page as ${name}`),
  unreadView(error, linkView),
];

export function readingView(reading: PageReading, views: ReadingViews): HTMLElement {
  const { name } = reading.renderer;
  const { linkView } = views;
  if (reading.kind === "unread") return h("div", { class: "reading" }, unreadParts(name, reading.error, linkView));
  const { view: valueView, isRead } = reading.renderer.viewOf(reading.value, views);
  const readBand = `Read by this page as ${name}`;
  if (isRead === undefined) return h("div", { class: "reading" }, h("p", { class: "band" }, readBand), valueView);
  const band = h("p", { class: "band" }, `Being read by this page as ${name}`);
  const view = h("div", { class: "reading" }, band, valueView);
  void isRead.then(
    () => band.replaceChildren(readBand),
    (error: unknown) => view.replaceChildren(...unreadParts(name, error, linkView)),
  );
  return view;
}

export function embeddedView({ link, inspection, reading }: PageRendering, views: ReadingViews): HTMLElement {
  if (reading !== undefined) return readingView(reading, views);
  const { linkView } = views;
  return h(
    "div",
    { class: "reading" },
    h("p", { class: "band" }, "Not read by this page"),
    inspection instanceof AbsentBlob ? unreadView(inspection, linkView) : h("p", { class: "note" }, linkView(link)),
  );
}
