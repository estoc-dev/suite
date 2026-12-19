import type { Link } from "@estoc/object";
import { frameScript } from "@estoc/sandbox-frame/frame-script";
import { fragmentOf, parseAddress, parseFragment } from "./address.ts";
import { DrawnFrames } from "./drawn-frames.ts";
import { Loads } from "./loads.ts";
import type { Load, Page } from "./page.ts";
import { pageView } from "./page-view.ts";
import { ShownPages } from "./shown-pages.ts";

const appFound = document.querySelector("#app");
if (appFound === null) throw new Error("the page holds no element #app");
const app = appFound;

const loads = new Loads();
const pages = new ShownPages(draw);
const takeDrag = () => document.body.classList.add("over");
const frames = new DrawnFrames(frameScript, takeDrag);

// why: an address does not say which load it is of, so an entry of the history keeps the key of its load.
function showEntry(): void {
  const { bundleUrl, link } = parseFragment(location.hash);
  let load = loads.findLoad(history.state);
  if (load === undefined && bundleUrl !== undefined) {
    load = loads.fetchFile(bundleUrl);
    history.replaceState(load.key, "");
  }
  void pages.show(load, link);
}

function go(load: Load, link?: Link<unknown>): void {
  const fragment = fragmentOf({ bundleUrl: load.bundleUrl, link });
  // why: an empty fragment given alone would leave the one that is there.
  if (load.key !== history.state || fragment !== location.hash)
    history.pushState(load.key, "", location.pathname + location.search + fragment);
  void pages.show(load, link);
}

// why: the links of one file are mostly absent from the next, so a file opens at its root.
function openFile(file: File): void {
  go(loads.readFile(file));
}

function openAddress(text: string): void {
  const { bundleUrl, link } = parseAddress(text);
  if (bundleUrl !== undefined) go(loads.fetchFile(bundleUrl), link);
}

function draw(page: Page): void {
  frames.removeAll();
  app.replaceChildren(...pageView(page, { openFile, openAddress, followLink: go }, frames));
  window.scrollTo(0, 0);
}

window.addEventListener("dragover", (event) => {
  event.preventDefault();
  takeDrag();
});
window.addEventListener("dragleave", () => document.body.classList.remove("over"));
window.addEventListener("drop", (event) => {
  event.preventDefault();
  document.body.classList.remove("over");
  const file = event.dataTransfer?.files[0];
  if (file !== undefined) openFile(file);
});
window.addEventListener("popstate", showEntry);

showEntry();
