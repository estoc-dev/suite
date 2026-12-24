// @vitest-environment happy-dom
import { encodeBundle } from "@estoc/bundle";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import { Closure, encodeObject, PlainBlob, Reference, schemaRoot } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { fragmentOf } from "../src/address.ts";
import { Loads } from "../src/loads.ts";
import { Load, type Page, readFile, readPage } from "../src/page.ts";
import { type PageActions, PageView } from "../src/page-view.tsx";
import { render } from "./fixtures.ts";

const photoBytes = Uint8Array.of(0, 10, 255);
const photo = new PlainBlob(photoBytes);
const albumSchema = schema("Album", { cover: link() });
const album = encodeObject(albumSchema, { cover: Reference.fromBlob(photo) });
const albumFile = new File([encodeBundle(album.link, (await Closure.readFrom(album)).blobs.values())], "album.eof");
const albumUrl = "https://example.com/album.eof";
const stray = new PlainBlob(Uint8Array.of(1));
const loads = new Loads();

const viewOf = (page: Page, actions: Partial<PageActions> = {}) =>
  render(
    <PageView
      page={page}
      actions={{ openFile: () => {}, openAddress: () => {}, followLink: () => {}, ...actions }}
      frameScript=""
    />,
  );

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
    view.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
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
    const view = viewOf(await readPage(loads.readFile(new File([photoBytes], "photo.jpg"))));
    expect(textsOf(view, "[role=alert] p:first-child")).toEqual([
      "photo.jpg is not a bundle: the bytes are not a CBOR sequence.",
    ]);
  });

  it("shows the root of an open file under its name and size, then its blobs", async () => {
    const view = viewOf(await readPage(loads.readFile(albumFile)));
    expect(textsOf(view, "header")).toEqual([`Inspector${`album.eof · ${albumFile.size} bytes`}Open another…`]);
    expect(textsOf(view, "h1")).toEqual(["Root"]);
    expect(textsOf(view, ".head dd:first-of-type")).toEqual([album.link]);
    expect(view.querySelectorAll(".blobs li")).toHaveLength(4);
  });

  it("names a file that does not hold the closure of its root, with a blob it leaves out", async () => {
    const file = new File([encodeBundle(album.link, [album, albumSchema, schemaRoot])], "album.eof");
    const view = viewOf(await readPage(loads.readFile(file)));
    expect(textsOf(view, "[role=alert] p:first-child")).toEqual([
      `album.eof does not hold the closure of its root: no blob is given for ${photo.link}.`,
    ]);
  });

  it.each([
    ["carries", [stray]],
    ["leaves out", []],
  ])(
    "names a link outside the closure as such, above the blobs of the closure, where the file %s its blob",
    async (_, strays) => {
      const file = new File(
        [encodeBundle(album.link, [...(await Closure.readFrom(album)).blobs.values(), ...strays])],
        "album.eof",
      );
      const view = viewOf(await readPage(loads.readFile(file), stray.link));
      expect(textsOf(view, "h1")).toEqual(["Outside the closure"]);
      expect(textsOf(view, "main > .card .note")).toEqual([
        "The root does not link to this blob, directly or through other objects.",
      ]);
      expect(view.querySelectorAll(".blobs li")).toHaveLength(4);
    },
  );

  it("leads from a blob of a fetched bundle to the others at the URL of that bundle", async () => {
    const load = new Load({ kind: "fetching", name: albumUrl }, readFile(albumFile), albumUrl);
    const view = viewOf(await readPage(load));
    expect(Array.from(view.querySelectorAll("main a"), (anchor) => anchor.getAttribute("href"))).toEqual(
      [
        albumSchema.link,
        photo.link,
        album.link,
        albumSchema.link,
        albumSchema.link,
        schemaRoot.link,
        photo.link,
        schemaRoot.link,
      ].map((link) => fragmentOf({ bundleUrl: albumUrl, link })),
    );
  });

  it("follows a link in the load of the page it is on", async () => {
    const load = loads.readFile(albumFile);
    const followedLinks: unknown[] = [];
    const view = viewOf(await readPage(load), { followLink: (...followed) => followedLinks.push(followed) });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    view.querySelector(`main a[href="#${photo.link}"]`)?.dispatchEvent(click);
    expect(followedLinks).toEqual([[load, photo.link]]);
    expect(click.defaultPrevented).toBe(true);
  });

  it("says of a signature that the page looks for no later identity version in the same file", async () => {
    const { identities, signatures, signedIdentities } = loadIdentity([ed25519]);
    const signer = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
    const signedIdentity = await signedIdentities.sign(identities.encode(signer.publicKey, { at: 0 }), signer);
    const signature = await signatures.sign(album, signer, signedIdentity);
    const blobs = (await Closure.readFrom(signature.object)).blobs.values();
    const file = new File([encodeBundle(signature.link, blobs)], "signature.eof");
    const view = viewOf(await readPage(loads.readFile(file)));
    expect(textsOf(view, ".card > .reading > .band")).toEqual(["Read by this page as a signature"]);
    expect(textsOf(view, ".card > .reading > .note")).toEqual([
      expect.stringContaining("a later one in the same file"),
    ]);
  });
});
