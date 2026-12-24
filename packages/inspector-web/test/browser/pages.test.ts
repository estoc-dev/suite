import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeMarkdownBody, markdownBodySchema, postSchema } from "@estoc/blog";
import { encodeBundle } from "@estoc/bundle";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import {
  Closure,
  DecodedObject,
  decodeBlob,
  encodeObject,
  type Link,
  ObjectValue,
  objectFormat,
  PlainBlob,
  Reference,
  schemaRoot,
} from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import { type Browser, chromium, type Frame, type Locator, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { fragmentOf } from "../../src/address.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

const photo = new PlainBlob(Uint8Array.of(0, 10, 255));
const albumSchema = schema("Album", { cover: link() });
const album = encodeObject(albumSchema, { cover: Reference.fromBlob(photo) });
const albumBytes = encodeBundle(album.link, (await Closure.readFrom(album)).blobs.values());
const emptyAlbum = encodeObject(schema("Album", {}), {});
const emptyAlbumBytes = encodeBundle(emptyAlbum.link, (await Closure.readFrom(emptyAlbum)).blobs.values());
const body = encodeMarkdownBody("## Identity\n\nA *word*, and [a link](https://example.com/).\n");
const bodyBytes = encodeBundle(body.link, (await Closure.readFrom(body)).blobs.values());
const post = encodeObject(postSchema, { title: "Identity", publishedOn: "2026-10-20", body: Reference.fromBlob(body) });
const postBytes = encodeBundle(post.link, (await Closure.readFrom(post)).blobs.values());
const { identities, signatures, signedIdentities } = loadIdentity([ed25519]);
const signer = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const signedIdentity = await signedIdentities.sign(identities.encode(signer.publicKey, { at: 0 }), signer);
const signature = await signatures.sign(post, signer, signedIdentity);
const signatureBytes = encodeBundle(signature.link, (await Closure.readFrom(signature.object)).blobs.values());
const misfitBody = new DecodedObject(objectFormat.encode(new ObjectValue(markdownBodySchema.link, { text: 7 })));
const misfitBodyBytes = encodeBundle(misfitBody.link, [misfitBody, markdownBodySchema, schemaRoot]);
const invoiceSchema = schema("Invoice", { "Net total": integer() });
const misnamedInvoice = decodeBlob(
  objectFormat.encode(new ObjectValue(invoiceSchema.link, { "Net  total": 7, more: { "Net  total": 7 } })),
);
const misnamedInvoiceBytes = encodeBundle(misnamedInvoice.link, [misnamedInvoice, invoiceSchema, schemaRoot]);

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
const addressFormsOf = (page: Page) => page.locator("form").count();

describe("the page in a browser", () => {
  it("shows two names that differ in their spaces alone as two, as fields and as keys", async () => {
    const page = await openPage();
    await chooseFile(page, "invoice.eof", misnamedInvoiceBytes);
    await expect.poll(() => page.locator("td > .name").allInnerTexts()).toEqual(["more", "Net  total", "Net total"]);
    expect(await page.locator(".key").allInnerTexts()).toEqual(["Net  total"]);
  });

  it("shows the fields of a blob followed to from their start, though those of the one before were scrolled", async () => {
    const page = await openPage();
    await page.setViewportSize({ width: 390, height: 800 });
    await chooseFile(page, "album.eof", albumBytes);
    const scrollOfFields = () => page.locator(".fields").evaluate(({ scrollLeft }) => scrollLeft);
    await page.locator(".fields").evaluate((fields) => {
      fields.scrollLeft = 20;
    });
    expect(await scrollOfFields()).toBe(20);
    await followLink(page, albumSchema.link);
    await expect.poll(() => fileAndHeadingOf(page)).toEqual(["album.eof", "Blob"]);
    expect(await scrollOfFields()).toBe(0);
  });

  it.each([
    ["another blob", body.link, markdownBodySchema.link],
    ["the blob shown", post.link, postSchema.link],
  ])("has the Tab key start from its top once %s is opened from the list", async (_, openedLink, schemaLink) => {
    const page = await openPage();
    await chooseFile(page, "post.eof", postBytes);
    const readFocus = () =>
      page.evaluate(() => {
        const part = document.activeElement?.closest("header, .head, .fields, .blobs");
        return [part?.className || part?.localName, document.activeElement?.getAttribute("href")];
      });

    await page.locator(".blobs").getByRole("link", { name: openedLink }).first().press("Enter");
    await expect.poll(readFocus).toEqual([undefined, null]);
    const focuses: unknown[] = [];
    for (let count = 0; count < 3; count += 1) {
      await page.keyboard.press("Tab");
      focuses.push(await readFocus());
    }
    expect(focuses).toEqual([
      ["header", "#"],
      ["header", null],
      ["head", fragmentOf({ link: schemaLink })],
    ]);
  });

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

const findBodyFrame = (page: Page): Promise<Frame> =>
  vi.waitFor(() => {
    const frame = page.frames().find((frame) => frame !== page.mainFrame());
    assert.exists(frame);
    return frame;
  });

const readBand = "Read by this page as the body of a post";
const unreadBand = "Not read by this page as the body of a post";

/** must: call this before the reading is drawn, and draw one alone until it gives `lastText`. */
const recordBandTexts = (page: Page, lastText: string): Promise<string[]> =>
  page.evaluate(
    (lastText) =>
      new Promise<string[]>((resolve) => {
        const texts: string[] = [];
        new MutationObserver((_, observer) => {
          const text = document.querySelector(".reading .band")?.textContent;
          if (text === undefined || text === null || texts.at(-1) === text) return;
          texts.push(text);
          if (text !== lastText) return;
          observer.disconnect();
          resolve(texts);
        }).observe(document, { subtree: true, childList: true, characterData: true });
      }),
    lastText,
  );

async function writeFileToDrop(name: string, bytes: Uint8Array): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "inspector-web-drop-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const path = join(folder, name);
  await writeFile(path, bytes);
  return path;
}

async function dropFile(page: Page, path: string, { x, y }: { readonly x: number; readonly y: number }) {
  const client = await page.context().newCDPSession(page);
  const drag = { x, y, data: { items: [], files: [path], dragOperationsMask: 1 } };
  for (const type of ["dragEnter", "dragOver", "drop"] as const)
    await client.send("Input.dispatchDragEvent", { type, ...drag });
}

async function findCenter(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  assert.exists(box);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

describe("a body in the page in a browser", () => {
  it("is shown in a frame of no origin, with links of the color of the page in each scheme, as tall as the body, and not in the page", async () => {
    const page = await openPage();
    const bandTexts = recordBandTexts(page, readBand);
    await chooseFile(page, "body.eof", bodyBytes);
    expect(await bandTexts).toEqual(["Being read by this page as the body of a post", readBand]);
    const frame = await findBodyFrame(page);
    await expect.poll(() => frame.evaluate(() => document.body.innerHTML)).toContain("<em>word</em>");
    expect(await frame.evaluate(() => origin)).toBe("null");
    const readLinkColors = async () => ({
      inFrame: await frame.evaluate(() => {
        const found = document.querySelector("a");
        return found === null ? undefined : getComputedStyle(found).color;
      }),
      inPage: await page
        .locator("main .link")
        .first()
        .evaluate((found) => getComputedStyle(found).color),
    });
    await page.emulateMedia({ colorScheme: "light" });
    const lightColors = await readLinkColors();
    await page.emulateMedia({ colorScheme: "dark" });
    const darkColors = await readLinkColors();
    expect(lightColors.inFrame).toBe(lightColors.inPage);
    expect(darkColors.inFrame).toBe(darkColors.inPage);
    expect(darkColors.inPage).not.toBe(lightColors.inPage);
    await expect
      .poll(async () => {
        const bodyHeight = await frame.evaluate(() =>
          Math.ceil(document.documentElement.getBoundingClientRect().height),
        );
        const frameHeight = await page.locator("iframe").evaluate((element) => element.getBoundingClientRect().height);
        return frameHeight - bodyHeight;
      })
      .toBe(0);
    expect(await page.locator("em").count()).toBe(0);
  });

  it("is said to be unread by the page, with why, where its data does not fit its schema, and is left to no frame", async () => {
    const page = await openPage();
    const bandTexts = recordBandTexts(page, unreadBand);
    await chooseFile(page, "misfit.eof", misfitBodyBytes);
    expect(await bandTexts).toEqual([unreadBand]);
    expect(await page.locator(".reading p").allTextContents()).toEqual([
      unreadBand,
      'the data does not fit its schema: ["text"]: not a string',
    ]);
    expect(await page.locator("iframe").count()).toBe(0);
  });

  it("is shown in a frame inside the post that a signature embeds", async () => {
    const page = await openPage();
    await chooseFile(page, "signature.eof", signatureBytes);
    const signatureReading = page.locator(":not(.reading) > .reading");
    const postReading = signatureReading.locator(":scope > .reading");
    const bodyReading = postReading.locator(":scope > .reading");
    const readBands = (reading: Locator) => reading.locator(":scope > .band").allTextContents();
    await expect.poll(() => readBands(bodyReading)).toEqual([readBand]);
    expect(await readBands(signatureReading)).toEqual(["Read by this page as a signature"]);
    expect(await readBands(postReading)).toEqual(["Read by this page as a post"]);
    expect(await postReading.locator(":scope > .post > .title").allTextContents()).toEqual(["Identity"]);
    expect(await bodyReading.locator("iframe").count()).toBe(1);
    const frame = await findBodyFrame(page);
    expect(await frame.evaluate(() => document.body.innerHTML)).toContain("<em>word</em>");
  });

  it("takes no file dropped on it, and is shown again as gone back to from one dropped beside it", async () => {
    const page = await openPage();
    await chooseFile(page, "post.eof", postBytes);
    await followLink(page, body.link);
    await expect.poll(() => page.locator(".reading .band").allTextContents()).toEqual([readBand]);
    const [fileOfBody, headingOfBody] = await fileAndHeadingOf(page);
    const path = await writeFileToDrop("album.eof", albumBytes);
    await dropFile(page, path, await findCenter(page, "iframe"));
    await dropFile(page, path, await findCenter(page, "header"));
    await expect.poll(() => fileAndHeadingOf(page)).toEqual(["album.eof", "Root"]);

    await page.goBack();
    await expect.poll(() => fileAndHeadingOf(page)).toEqual([fileOfBody, headingOfBody]);
    await expect.poll(() => page.locator(".reading .band").allTextContents()).toEqual([readBand]);
  });
});
