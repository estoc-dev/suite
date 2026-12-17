import { type Address, fragmentOf, parseAddress, parseFragment } from "./address.ts";
import type { Page } from "./page.ts";
import { pageView } from "./page-view.ts";
import { ShownPages } from "./shown-pages.ts";

const appFound = document.querySelector("#app");
if (appFound === null) throw new Error("the page holds no element #app");
const app = appFound;

const pages = new ShownPages(draw);

function show(): void {
  void pages.show(parseFragment(location.hash));
}

function go(address: Address): void {
  const fragment = fragmentOf(address);
  // why: an empty fragment given alone would leave the one that is there.
  if (fragment !== location.hash) history.pushState(null, "", location.pathname + location.search + fragment);
  show();
}

// why: the links of one file are mostly absent from the next, so a file opens at its root.
function openFile(file: File): void {
  pages.chooseFile(file);
  go({});
}

function openAddress(text: string): void {
  pages.dropFetchedFile();
  go(parseAddress(text));
}

function draw(page: Page): void {
  app.replaceChildren(...pageView(page, { openFile, openAddress }));
  window.scrollTo(0, 0);
}

window.addEventListener("dragover", (event) => {
  event.preventDefault();
  document.body.classList.add("over");
});
window.addEventListener("dragleave", () => document.body.classList.remove("over"));
window.addEventListener("drop", (event) => {
  event.preventDefault();
  document.body.classList.remove("over");
  const file = event.dataTransfer?.files[0];
  if (file !== undefined) openFile(file);
});
window.addEventListener("hashchange", show);

show();
