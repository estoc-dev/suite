import { type Address, fragmentOf, parseAddress, parseFragment } from "./address.ts";
import { latestOnly } from "./latest.ts";
import { type FileFailure, fetchFile, type OpenFile, type Page, pageOf, readFile } from "./page.ts";
import { pageView } from "./page-view.ts";

const appFound = document.querySelector("#app");
if (appFound === null) throw new Error("the page holds no element #app");
const app = appFound;

type FileTask = Promise<OpenFile | FileFailure>;

let chosenFileTask: FileTask | undefined;
let fetchedFile: { readonly bundleUrl: string; readonly fileTask: FileTask } | undefined;

const drawLatest = latestOnly(draw);

// why: a site can put another file at the same URL, so the links of a bundle are followed in the file
// that was fetched, until the URL is opened again.
function fileTaskAt(bundleUrl: string | undefined): FileTask | undefined {
  if (bundleUrl === undefined) return chosenFileTask;
  if (fetchedFile?.bundleUrl !== bundleUrl) {
    fetchedFile = { bundleUrl, fileTask: fetchFile(bundleUrl) };
    draw({ kind: "fetching", name: bundleUrl });
  }
  return fetchedFile.fileTask;
}

function show(): void {
  const address = parseFragment(location.hash);
  void drawLatest(pageOf(fileTaskAt(address.bundleUrl), address));
}

function go(address: Address): void {
  const fragment = fragmentOf(address);
  // why: an empty fragment given alone would leave the one that is there.
  if (fragment !== location.hash) history.pushState(null, "", location.pathname + location.search + fragment);
  show();
}

// why: the links of one file are mostly absent from the next, so a file opens at its root.
function openFile(file: File): void {
  chosenFileTask = readFile(file);
  go({});
}

function openAddress(text: string): void {
  fetchedFile = undefined;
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
