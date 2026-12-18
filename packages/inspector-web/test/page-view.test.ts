// @vitest-environment happy-dom
import { markdownBodyOf, postSchema } from "@estoc/blog";
import { encodeBundle } from "@estoc/bundle";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import { Blob, encodeObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { assert, describe, expect, it, vi } from "vitest";
import { fragmentOf } from "../src/address.ts";
import { h } from "../src/dom.ts";
import { Loads } from "../src/loads.ts";
import { Load, type Page, pageOf, readFile } from "../src/page.ts";
import { type PageActions, pageView } from "../src/page-view.ts";

const photoBytes = Uint8Array.of(0, 10, 255);
const photo = new Blob(photoBytes);
const albumSchema = schema("Album", { cover: link() });
const album = encodeObject(albumSchema, { cover: new LinkValue(photo.link) });
const albumFile = new File([encodeBundle(album.link, [album, photo])], "album.eof");
const albumUrl = "https://example.com/album.eof";

const body = markdownBodyOf("## Identity\n");
const post = encodeObject(postSchema, { title: "Identity", publishedOn: "2026-10-20", body: new LinkValue(body.link) });
const postFile = new File([encodeBundle(post.link, [post, body])], "post.eof");
const loads = new Loads();

const viewOf = (page: Page, actions: Partial<PageActions> = {}) =>
  h("div", null, pageView(page, { openFile: () => {}, openAddress: () => {}, followLink: () => {}, ...actions }));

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

  it("names the file being read, and leaves no link of the file before it to follow", () => {
    const view = viewOf({ kind: "reading", name: "album.eof" });
    expect(textsOf(view, "[role=status]")).toEqual(["Reading album.eof…"]);
    expect(view.querySelectorAll("a")).toHaveLength(0);
  });

  it("names the file being fetched", () => {
    expect(textsOf(viewOf({ kind: "fetching", name: albumUrl }), "[role=status]")).toEqual([`Fetching ${albumUrl}…`]);
  });

  it("says of a file that could not be fetched how a site lets a page read it, and what the browser said", () => {
    const view = viewOf({ kind: "unfetched", name: albumUrl, error: new TypeError("Failed to fetch") });
    expect(textsOf(view, "[role=alert] p")).toEqual([
      `${albumUrl} could not be fetched.`,
      "If the site can be reached, check that it lets other pages read the file, which it does with the header access-control-allow-origin.",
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
    const view = viewOf(await pageOf(loads.readFile(new File([photoBytes], "photo.jpg"))));
    expect(textsOf(view, "[role=alert] p:first-child")).toEqual([
      "photo.jpg is not a bundle: the bytes are not a CBOR sequence.",
    ]);
  });

  it("shows the root of an open file under its name and size, then its blobs", async () => {
    const view = viewOf(await pageOf(loads.readFile(albumFile)));
    expect(textsOf(view, "header")).toEqual([`Inspector${`album.eof · ${albumFile.size} bytes`}Open another…`]);
    expect(textsOf(view, "h1")).toEqual(["Root"]);
    expect(textsOf(view, ".head dd:first-of-type")).toEqual([album.link]);
    expect(view.querySelectorAll(".blobs li")).toHaveLength(2);
  });

  it("says of a link the file has no blob for that a bundle can leave blobs out", async () => {
    const view = viewOf(await pageOf(loads.readFile(albumFile), albumSchema.link));
    expect(textsOf(view, "h1")).toEqual(["Absent"]);
    expect(textsOf(view, "main > .note")).toEqual([
      "A bundle need not be complete: it can leave out a blob that its reader already holds.",
    ]);
  });

  it("leads from a blob of a fetched bundle to the others at the URL of that bundle", async () => {
    const load = new Load({ kind: "fetching", name: albumUrl }, readFile(albumFile), albumUrl);
    const view = viewOf(await pageOf(load));
    expect(Array.from(view.querySelectorAll("main a"), (anchor) => anchor.getAttribute("href"))).toEqual(
      [albumSchema.link, photo.link, album.link, albumSchema.link, photo.link].map((link) =>
        fragmentOf({ bundleUrl: albumUrl, link }),
      ),
    );
  });

  it("follows a link in the load of the page it is on", async () => {
    const load = loads.readFile(albumFile);
    const followedLinks: unknown[] = [];
    const view = viewOf(await pageOf(load), { followLink: (...followed) => followedLinks.push(followed) });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    view.querySelector(`main a[href="#${photo.link}"]`)?.dispatchEvent(click);
    expect(followedLinks).toEqual([[load, photo.link]]);
    expect(click.defaultPrevented).toBe(true);
  });

  it("shows a post with its body, whose link is followed in the load of the page", async () => {
    const load = loads.readFile(postFile);
    const followedLinks: unknown[] = [];
    const view = viewOf(await pageOf(load), { followLink: (...followed) => followedLinks.push(followed) });
    await vi.waitFor(() => expect(textsOf(view, ".embedded .rendered h2")).toEqual(["Identity"]));
    expect(textsOf(view, ".post-title")).toEqual(["Identity"]);
    view.querySelector(".embedded a")?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(followedLinks).toEqual([[load, body.link]]);
  });

  it("renders an object from its file alone, though a file opened before gives what it lacks", async () => {
    const { publish, signatures } = loadIdentity([ed25519]);
    const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
    const signature = await signatures.sign(body, root, await publish(root, { at: 0 }));
    const signatureBlobs = signature.blobs.filter((blob) => blob.link === signature.link);
    const whole = new File([encodeBundle(signature.link, [...signature.blobs, body])], "signature.eof");
    const alone = new File([encodeBundle(signature.link, signatureBlobs)], "signature-alone.eof");
    const wholeView = viewOf(await pageOf(loads.readFile(whole)));
    await vi.waitFor(() => expect(textsOf(wholeView, ".rendering > .band")).toEqual(["Rendered by this page"]));
    const view = viewOf(await pageOf(loads.readFile(alone)));
    await vi.waitFor(() =>
      expect(textsOf(view, ".rendering > p")).toEqual([
        "Not rendered by this page",
        `No blob is given for ${signature.signedIdentity.link}.`,
      ]),
    );
  });

  it("leaves to the browser a click that opens a link in another tab", async () => {
    const followedLinks: unknown[] = [];
    const view = viewOf(await pageOf(loads.readFile(albumFile)), {
      followLink: (...followed) => followedLinks.push(followed),
    });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    view.querySelector(`main a[href="#${photo.link}"]`)?.dispatchEvent(click);
    expect(followedLinks).toEqual([]);
    expect(click.defaultPrevented).toBe(false);
  });
});
