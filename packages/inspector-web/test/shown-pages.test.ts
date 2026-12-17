import { createServer, type ServerResponse } from "node:http";
import { encodeBundle } from "@estoc/bundle";
import { Blob, encodeObject, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { afterAll, describe, expect, it } from "vitest";
import type { Page } from "../src/page.ts";
import { ShownPages } from "../src/shown-pages.ts";

const photo = new Blob(Uint8Array.of(0, 10, 255));
const albumSchema = schema("Album", { cover: link() });
const album = encodeObject(albumSchema, { cover: new LinkValue(photo.link) });
const albumBytes = encodeBundle(album.link, [album, photo]);
const emptyAlbum = encodeObject(schema("Album", {}), {});
const emptyAlbumFile = new File([encodeBundle(emptyAlbum.link, [emptyAlbum])], "empty.eof");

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

  it("are closed until a file is chosen, then of that file", async () => {
    const { pages, drawnPages } = shownPages();
    await pages.show({});
    pages.chooseFile(emptyAlbumFile);
    await pages.show({});
    expect(drawnPages).toMatchObject([{ kind: "closed" }, { kind: "open", name: "empty.eof", link: emptyAlbum.link }]);
  });

  it("follow the links of a fetched bundle in the file that was fetched", async () => {
    const bundleUrl = `${origin}/album.eof`;
    const { pages, drawnPages } = shownPages();
    await pages.show({ bundleUrl });
    await pages.show({ bundleUrl, link: photo.link });
    expect(drawnPages).toMatchObject([
      { kind: "fetching", name: bundleUrl },
      { kind: "open", name: bundleUrl, link: album.link },
      { kind: "open", name: bundleUrl, link: photo.link },
    ]);
    expect(requestedUrls.filter((url) => url === "/album.eof")).toHaveLength(1);
  });

  it("fetch a bundle again once its fetched file is dropped", async () => {
    const bundleUrl = `${origin}/again.eof`;
    const { pages, drawnPages } = shownPages();
    await pages.show({ bundleUrl });
    pages.dropFetchedFile();
    await pages.show({ bundleUrl });
    expect(drawnPages.map(({ kind }) => kind)).toEqual(["fetching", "open", "fetching", "open"]);
    expect(requestedUrls.filter((url) => url === "/again.eof")).toHaveLength(2);
  });

  it("are of the fetch at an address gone back to, and not of the file shown meanwhile, until it ends", async () => {
    const bundleUrl = `${origin}/held.eof`;
    const { pages, drawnPages } = shownPages();
    const firstPage = pages.show({ bundleUrl });
    pages.chooseFile(emptyAlbumFile);
    await pages.show({});
    expect(drawnPages.at(-1)).toMatchObject({ kind: "open", name: "empty.eof" });

    const lastPage = pages.show({ bundleUrl, link: photo.link });
    expect(drawnPages.at(-1)).toEqual({ kind: "fetching", name: bundleUrl });

    await expect.poll(() => heldResponses).toHaveLength(1);
    heldResponses[0]?.end(albumBytes);
    await Promise.all([firstPage, lastPage]);
    expect(drawnPages.map(({ kind }) => kind)).toEqual(["fetching", "open", "fetching", "open"]);
    expect(drawnPages.at(-1)).toMatchObject({ kind: "open", name: bundleUrl, link: photo.link });
  });
});
