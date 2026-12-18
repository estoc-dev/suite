import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeBundle } from "@estoc/bundle";
import { Blob, encodeObject, type Link, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { type Browser, chromium, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));

const photo = new Blob(Uint8Array.of(0, 10, 255));
const album = encodeObject(schema("Album", { cover: link() }), { cover: new LinkValue(photo.link) });
const albumBytes = encodeBundle(album.link, [album, photo]);
const emptyAlbum = encodeObject(schema("Album", {}), {});
const emptyAlbumBytes = encodeBundle(emptyAlbum.link, [emptyAlbum]);

let builtPages: string;
let browser: Browser;

beforeAll(async () => {
  builtPages = await mkdtemp(join(tmpdir(), "inspector-web-"));
  await build({ root, logLevel: "error", build: { outDir: builtPages } });
  browser = await chromium.launch();
  return async () => {
    await browser.close();
    await rm(builtPages, { recursive: true });
  };
});

async function openPage(): Promise<Page> {
  const server = await preview({
    root,
    logLevel: "error",
    build: { outDir: builtPages },
    preview: { host: "127.0.0.1", port: 0 },
  });
  onTestFinished(() => server.close());
  const [origin] = server.resolvedUrls?.local ?? [];
  assert.exists(origin);
  const context = await browser.newContext();
  onTestFinished(() => context.close());
  const page = await context.newPage();
  await page.goto(origin);
  return page;
}

async function serveAlbumThenEmptyAlbum(): Promise<{ readonly bundleUrl: string; readonly requestedUrls: unknown[] }> {
  const requestedUrls: unknown[] = [];
  const site = createServer(({ url }, response) => {
    requestedUrls.push(url);
    response.setHeader("access-control-allow-origin", "*");
    response.end(requestedUrls.length === 1 ? albumBytes : emptyAlbumBytes);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => void site.close());
  const address = site.address();
  assert(address !== null && typeof address !== "string");
  return { bundleUrl: `http://127.0.0.1:${address.port}/album.eof`, requestedUrls };
}

const chooseFile = (page: Page, name: string, bytes: Uint8Array) =>
  page
    .locator("input[type=file]")
    .setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });

async function openAddress(page: Page, bundleUrl: string): Promise<void> {
  await page.getByRole("textbox").fill(bundleUrl);
  await page.getByRole("button", { name: "Open" }).click();
}

const followLink = (page: Page, followedLink: Link<unknown>) =>
  page.getByRole("link", { name: followedLink }).first().click();

const showStartPage = (page: Page) => page.getByRole("link", { name: "Inspector" }).click();

const fileAndHeadingOf = (page: Page) => page.locator("header .mono, main h1").allTextContents();
const addressFormsOf = (page: Page) => page.locator("form.address").count();

describe("the page in a browser", () => {
  it("shows a blob gone back to in the file it was of, though another file was chosen after it", async () => {
    const page = await openPage();
    await chooseFile(page, "album.eof", albumBytes);
    await followLink(page, photo.link);
    await expect.poll(() => fileAndHeadingOf(page)).toEqual(["album.eof", "Blob"]);
    await chooseFile(page, "empty.eof", emptyAlbumBytes);
    await expect.poll(() => fileAndHeadingOf(page)).toEqual(["empty.eof", "Root"]);

    await page.goBack();
    await expect.poll(() => fileAndHeadingOf(page)).toEqual(["album.eof", "Blob"]);
    await page.goForward();
    await expect.poll(() => fileAndHeadingOf(page)).toEqual(["empty.eof", "Root"]);
  });

  it("shows a chosen file gone back to past the start page that its header leads to", async () => {
    const { bundleUrl } = await serveAlbumThenEmptyAlbum();
    const page = await openPage();
    await chooseFile(page, "empty.eof", emptyAlbumBytes);
    await showStartPage(page);
    await openAddress(page, bundleUrl);
    await expect.poll(() => fileAndHeadingOf(page)).toEqual([bundleUrl, "Root"]);

    await page.goBack();
    await expect.poll(() => addressFormsOf(page)).toBe(1);
    await page.goBack();
    await expect.poll(() => fileAndHeadingOf(page)).toEqual(["empty.eof", "Root"]);
  });

  it("shows a blob gone back to in the file fetched first, though its address was opened again and gave another", async () => {
    const { bundleUrl, requestedUrls } = await serveAlbumThenEmptyAlbum();
    const page = await openPage();
    await openAddress(page, bundleUrl);
    await followLink(page, photo.link);
    await expect.poll(() => fileAndHeadingOf(page)).toEqual([bundleUrl, "Blob"]);
    await showStartPage(page);
    await openAddress(page, bundleUrl);
    await expect.poll(() => fileAndHeadingOf(page)).toEqual([bundleUrl, "Root"]);

    await page.goBack();
    await expect.poll(() => addressFormsOf(page)).toBe(1);
    await page.goBack();
    await expect.poll(() => fileAndHeadingOf(page)).toEqual([bundleUrl, "Blob"]);
    expect(requestedUrls).toHaveLength(2);
  });
});
