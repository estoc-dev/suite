// @vitest-environment happy-dom
import { encodeBundle } from "@estoc/bundle";
import { Blob, encodeObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { fragmentOf } from "../src/address.ts";
import { h } from "../src/dom.ts";
import { type Page, pageOf, readFile } from "../src/page.ts";
import { type PageActions, pageView } from "../src/page-view.ts";

const photoBytes = Uint8Array.of(0, 10, 255);
const photo = new Blob(photoBytes);
const albumSchema = schema("Album", { cover: link() });
const album = encodeObject(albumSchema, { cover: new LinkValue(photo.link) });
const albumFile = new File([encodeBundle(album.link, [album, photo])], "album.eof");
const albumUrl = "https://example.com/album.eof";

const viewOf = (page: Page, actions: Partial<PageActions> = {}) =>
  h("div", null, pageView(page, { openFile: () => {}, openAddress: () => {}, ...actions }));

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

describe("the view of a page", () => {
  it("has a place to choose a file, and one for an address, where none is open", () => {
    const view = viewOf({ kind: "closed" });
    expect(view.querySelectorAll("input[type=file]")).toHaveLength(1);
    expect(view.querySelectorAll("input[type=url]")).toHaveLength(1);
    expect(view.querySelectorAll("[role=alert]")).toHaveLength(0);
  });

  it("names a file that could not be read, with what stopped the reading", () => {
    const view = viewOf({ kind: "unread", name: "lost.eof", error: new Error("the file was removed") });
    expect(textsOf(view, "[role=alert] p")).toEqual(["lost.eof could not be read.", "the file was removed"]);
  });

  it("opens the address that is written in its place", () => {
    const openedAddresses: string[] = [];
    const view = viewOf({ kind: "closed" }, { openAddress: (text) => openedAddresses.push(text) });
    const input = view.querySelector<HTMLInputElement>("input[type=url]");
    assert.exists(input);
    input.value = albumUrl;
    view.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(openedAddresses).toEqual([albumUrl]);
  });

  it("names the file being fetched", () => {
    expect(textsOf(viewOf({ kind: "fetching", name: albumUrl }), "[role=status]")).toEqual([`Fetching ${albumUrl}…`]);
  });

  it("says of a file that could not be fetched how a site lets a page read it, and what the browser said", () => {
    const view = viewOf({ kind: "unfetched", name: albumUrl, error: new TypeError("Failed to fetch") });
    expect(textsOf(view, "[role=alert] p")).toEqual([
      `${albumUrl} could not be fetched.`,
      "A browser does not tell the page what stopped it. If the site can be reached, check that it lets other pages read the file, which it does with the header access-control-allow-origin.",
      "Failed to fetch",
    ]);
  });

  it("says with which status a site answered that gave no file", () => {
    const view = viewOf({ kind: "unserved", name: albumUrl, status: 404 });
    expect(textsOf(view, "[role=alert] p")).toEqual([
      `${albumUrl} could not be fetched: the site answered with status 404.`,
    ]);
  });

  it("leaves no link to follow, and a place to choose a file, where the file could not be read", () => {
    const view = viewOf({ kind: "unread", name: "lost.eof", error: new Error("the file was removed") });
    expect(view.querySelectorAll("a")).toHaveLength(0);
    expect(textsOf(view, "header")).toEqual(["Inspector"]);
    expect(view.querySelectorAll("input[type=file]")).toHaveLength(1);
  });

  it("names a file that is not a bundle, with why it is refused", async () => {
    const view = viewOf(await pageOf(readFile(new File([photoBytes], "photo.jpg")), {}));
    expect(textsOf(view, "[role=alert] p:first-child")).toEqual([
      "photo.jpg is not a bundle: the bytes are not a CBOR sequence.",
    ]);
  });

  it("shows the root of an open file under its name and size, then its blobs", async () => {
    const view = viewOf(await pageOf(readFile(albumFile), {}));
    expect(textsOf(view, "header")).toEqual([`Inspector${`album.eof · ${albumFile.size} bytes`}Open another…`]);
    expect(textsOf(view, "h1")).toEqual(["Root"]);
    expect(textsOf(view, ".head dd:first-of-type")).toEqual([album.link]);
    expect(view.querySelectorAll(".blobs li")).toHaveLength(2);
  });

  it("says of a link the file has no blob for that a bundle can leave blobs out", async () => {
    const view = viewOf(await pageOf(readFile(albumFile), { link: albumSchema.link }));
    expect(textsOf(view, "h1")).toEqual(["Absent"]);
    expect(textsOf(view, "main > .note")).toEqual([
      "A bundle need not be complete: it can leave out a blob that its reader already holds.",
    ]);
  });

  it("leads from a blob of a fetched bundle to the others at the URL of that bundle", async () => {
    const view = viewOf(await pageOf(readFile(albumFile), { bundleUrl: albumUrl }));
    expect(Array.from(view.querySelectorAll("main a"), (anchor) => anchor.getAttribute("href"))).toEqual(
      [albumSchema.link, photo.link, album.link, albumSchema.link, photo.link].map((link) =>
        fragmentOf({ bundleUrl: albumUrl, link }),
      ),
    );
  });
});
