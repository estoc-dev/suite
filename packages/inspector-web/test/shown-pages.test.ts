import { createServer, type ServerResponse } from "node:http";
import { encodeBundle } from "@estoc/bundle";
import { Closure, encodeObject, PlainBlob, Reference } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { afterAll, describe, expect, it } from "vitest";
import { Loads } from "../src/loads.ts";
import type { Page } from "../src/page.ts";
import { ShownPages } from "../src/shown-pages.ts";

const photo = new PlainBlob(Uint8Array.of(0, 10, 255));
const albumSchema = schema("Album", { cover: link() });
const album = encodeObject(albumSchema, { cover: Reference.fromBlob(photo) });
const albumBytes = encodeBundle(album.link, (await Closure.readFrom(album)).blobs.values());
const albumFile = new File([albumBytes], "album.eof");
const emptyAlbum = encodeObject(schema("Album", {}), {});
const emptyAlbumBytes = encodeBundle(emptyAlbum.link, (await Closure.readFrom(emptyAlbum)).blobs.values());
const emptyAlbumFile = new File([emptyAlbumBytes], "empty.eof");

function heldFile(name: string): { readonly file: Pick<File, "name" | "arrayBuffer">; readonly give: () => void } {
  let give = () => {};
  const bytes = new Promise<ArrayBuffer>((resolve) => {
    give = () => resolve(emptyAlbumBytes.slice().buffer);
  });
  return { file: { name, arrayBuffer: () => bytes }, give: () => give() };
}

describe("the pages shown", async () => {
  const requestedUrls: (string | undefined)[] = [];
  const heldResponses: ServerResponse[] = [];
  const site = createServer(({ url }, response) => {
    requestedUrls.push(url);
    if (url === "/held.eof") heldResponses.push(response);
    else response.end(albumBytes);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const address = site.address();
  if (address === null || typeof address === "string") throw new Error("the site has no port");
  const origin = `http://127.0.0.1:${address.port}`;
  afterAll(() => void site.close());

  function shownPages(): { readonly pages: ShownPages; readonly drawnPages: Page[] } {
    const drawnPages: Page[] = [];
    return { pages: new ShownPages((page) => drawnPages.push(page)), drawnPages };
  }

  it("are closed where there is no load, then of the file that is read", async () => {
    const { pages, drawnPages } = shownPages();
    await pages.show(undefined);
    await pages.show(new Loads().readFile(emptyAlbumFile));
    expect(drawnPages).toMatchObject([
      { kind: "closed" },
      { kind: "reading", name: "empty.eof" },
      { kind: "open", name: "empty.eof", link: emptyAlbum.link },
    ]);
  });

  it("are of the reading of a file once it is chosen, and not of the file shown before it, until it ends", async () => {
    const loads = new Loads();
    const { pages, drawnPages } = shownPages();
    await pages.show(loads.readFile(albumFile));
    const held = heldFile("held.eof");
    const lastPage = pages.show(loads.readFile(held.file));
    expect(drawnPages.at(-1)).toEqual({ kind: "reading", name: "held.eof" });

    held.give();
    await lastPage;
    expect(drawnPages.at(-1)).toMatchObject({ kind: "open", name: "held.eof", link: emptyAlbum.link });
  });

  it("are of the file a link was drawn from, though another file was chosen after it", async () => {
    const loads = new Loads();
    const { pages, drawnPages } = shownPages();
    const albumLoad = loads.readFile(albumFile);
    await pages.show(albumLoad);
    await pages.show(loads.readFile(emptyAlbumFile));
    await pages.show(albumLoad, photo.link);
    expect(drawnPages.at(-1)).toMatchObject({
      kind: "open",
      name: "album.eof",
      link: photo.link,
      rendering: { inspection: photo },
    });
  });

  it("follow the links of a fetched bundle in the file that was fetched", async () => {
    const bundleUrl = `${origin}/album.eof`;
    const { pages, drawnPages } = shownPages();
    const load = new Loads().fetchFile(bundleUrl);
    await pages.show(load);
    await pages.show(load, photo.link);
    expect(drawnPages).toMatchObject([
      { kind: "fetching", name: bundleUrl },
      { kind: "open", name: bundleUrl, link: album.link },
      { kind: "open", name: bundleUrl, link: photo.link },
    ]);
    expect(requestedUrls.filter((url) => url === "/album.eof")).toHaveLength(1);
  });

  it("fetch a URL once for each load of it", async () => {
    const bundleUrl = `${origin}/again.eof`;
    const loads = new Loads();
    const { pages, drawnPages } = shownPages();
    const firstLoad = loads.fetchFile(bundleUrl);
    await pages.show(firstLoad);
    await pages.show(loads.fetchFile(bundleUrl));
    await pages.show(firstLoad, photo.link);
    expect(drawnPages.map(({ kind }) => kind)).toEqual(["fetching", "open", "fetching", "open", "open"]);
    expect(requestedUrls.filter((url) => url === "/again.eof")).toHaveLength(2);
  });

  it("are of the fetch at an address gone back to, and not of the file shown meanwhile, until it ends", async () => {
    const bundleUrl = `${origin}/held.eof`;
    const loads = new Loads();
    const { pages, drawnPages } = shownPages();
    const fetchLoad = loads.fetchFile(bundleUrl);
    const firstPage = pages.show(fetchLoad);
    await pages.show(loads.readFile(emptyAlbumFile));
    expect(drawnPages.at(-1)).toMatchObject({ kind: "open", name: "empty.eof" });

    const lastPage = pages.show(fetchLoad, photo.link);
    expect(drawnPages.at(-1)).toEqual({ kind: "fetching", name: bundleUrl });

    await expect.poll(() => heldResponses).toHaveLength(1);
    heldResponses[0]?.end(albumBytes);
    await Promise.all([firstPage, lastPage]);
    expect(drawnPages.map(({ kind }) => kind)).toEqual(["fetching", "reading", "open", "fetching", "open"]);
    expect(drawnPages.at(-1)).toMatchObject({ kind: "open", name: bundleUrl, link: photo.link });
  });
});
