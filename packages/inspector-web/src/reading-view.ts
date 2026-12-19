import { AbsentBlob } from "@estoc/object";
import { h } from "./dom.ts";
import type { DrawnFrames } from "./drawn-frames.ts";
import type { LinkView } from "./link-view.ts";
import type { Reading } from "./reading.ts";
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

export function readingView(reading: Reading, linkView: LinkView, frames: DrawnFrames): HTMLElement {
  const { name } = reading.as;
  if (reading.kind === "unread") return h("div", { class: "reading" }, unreadParts(name, reading.error, linkView));
  const view: HTMLElement = h(
    "div",
    { class: "reading" },
    h("p", { class: "band" }, `Read by this page as ${name}`),
    reading.as.viewOf(reading.value, {
      linkView,
      frames,
      showUnread: (error) => view.replaceChildren(...unreadParts(name, error, linkView)),
    }),
  );
  return view;
}
