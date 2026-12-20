import { bundleExtension } from "@estoc/bundle";
import { AbsentBlob, type Link } from "@estoc/object";
import { blobListView } from "./blob-list-view.ts";
import { type Child, h, mono, muted } from "./dom.ts";
import type { DrawnFrames } from "./drawn-frames.ts";
import { inspectionView } from "./inspection-view.ts";
import { bundleLinkView } from "./link-view.ts";
import type { FileFailure, Load, Page, ShownFile } from "./page.ts";
import { readingView } from "./reading-view.ts";
import { messageOf, sizeOf } from "./text.ts";

export interface PageActions {
  openFile(file: File): void;
  openAddress(text: string): void;
  followLink(load: Load, link: Link<unknown>): void;
}

function filePicker(label: string, { openFile }: PageActions): HTMLElement {
  const input = h("input", {
    type: "file",
    onChange: () => {
      const file = input.files?.[0];
      if (file !== undefined) openFile(file);
    },
  });
  return h("label", { class: "button" }, label, input);
}

function addressForm({ openAddress }: PageActions): HTMLElement {
  const input = h("input", {
    type: "url",
    required: true,
    pattern: "https?://.+",
    title: "An address that starts with https:// or http://",
    placeholder: `https://example.com/post${bundleExtension}`,
    "aria-label": `Address of an ${bundleExtension} file`,
  });
  return h(
    "form",
    {
      class: "address",
      onSubmit: (event) => {
        event.preventDefault();
        openAddress(input.value);
      },
    },
    input,
    h("button", { class: "button" }, "Open"),
  );
}

function failureTexts(failure: FileFailure): Child {
  const name = mono(failure.name);
  switch (failure.kind) {
    case "unread":
      return [h("p", null, name, " could not be read."), h("p", { class: "note" }, messageOf(failure.error))];
    case "unfetched":
      return [
        h("p", null, name, " could not be fetched."),
        h(
          "p",
          { class: "note" },
          "If the site can be reached, check that it lets other pages read the file, which it does with the header ",
          mono("access-control-allow-origin"),
          ".",
        ),
        h("p", { class: "note" }, messageOf(failure.error)),
      ];
    case "unserved":
      return h("p", null, name, ` could not be fetched: the site answered with status ${failure.status}.`);
    case "refused": {
      const { error } = failure;
      const cause = error instanceof Error ? error.cause : undefined;
      return [
        h("p", null, name, " is not a bundle: ", messageOf(error), "."),
        cause !== undefined && h("p", { class: "note" }, messageOf(cause)),
      ];
    }
    case "incomplete":
      return [
        h("p", null, name, " does not hold the closure of its root: ", messageOf(failure.error), "."),
        h(
          "p",
          { class: "note" },
          "This page reads nothing but the file, so it opens a bundle only with every blob that its root links to, directly or through others.",
        ),
      ];
  }
}

function openView(actions: PageActions, above: Child): HTMLElement {
  return h(
    "main",
    null,
    above,
    h(
      "section",
      { class: "drop" },
      h("p", null, "Drop an ", mono(bundleExtension), " file anywhere on the page, or choose one."),
      filePicker("Choose a file…", actions),
      h("p", { class: "note" }, "The file is read in this page, and is sent nowhere."),
    ),
    h(
      "section",
      { class: "remote" },
      h("p", null, "Or open one by its address on a site."),
      addressForm(actions),
      h("p", { class: "note" }, "This page fetches it from that site, which has to let other pages read it."),
    ),
  );
}

function fileView(
  { load, closure, blobs, link, inspection, reading }: ShownFile,
  { followLink }: PageActions,
  frames: DrawnFrames,
): HTMLElement {
  const isOutsideClosure = inspection instanceof AbsentBlob;
  const linkView = bundleLinkView(load.bundleUrl, (followedLink) => followLink(load, followedLink));
  return h(
    "main",
    null,
    h("h1", null, link === closure.root.link ? "Root" : isOutsideClosure ? "Outside the closure" : "Blob"),
    inspectionView(inspection, linkView, reading && readingView(reading, linkView, frames)),
    h("h2", null, "Blobs in the closure ", muted(`· ${blobs.length}`)),
    blobListView(blobs, link, linkView),
  );
}

function mainView(page: Page, actions: PageActions, frames: DrawnFrames): HTMLElement {
  switch (page.kind) {
    case "open":
      return fileView(page, actions, frames);
    case "reading":
      return h("main", null, h("p", { role: "status" }, "Reading ", mono(page.name), "…"));
    case "fetching":
      return h("main", null, h("p", { role: "status" }, "Fetching ", mono(page.name), "…"));
    case "closed":
      return openView(actions, undefined);
    default:
      return openView(actions, h("div", { class: "failure", role: "alert" }, failureTexts(page)));
  }
}

export function pageView(page: Page, actions: PageActions, frames: DrawnFrames): HTMLElement[] {
  return [
    page.kind === "open"
      ? h(
          "header",
          null,
          // why: the loads are held by this document, which a link to its address would have the browser load anew.
          h("a", { class: "brand link", href: "#" }, "Inspector"),
          h("span", null, mono(page.name), muted(` · ${sizeOf(page.bytes)}`)),
          filePicker("Open another…", actions),
        )
      : h("header", null, h("span", { class: "brand" }, "Inspector")),
    mainView(page, actions, frames),
  ];
}
