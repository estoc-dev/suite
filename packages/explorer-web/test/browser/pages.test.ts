import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeMarkdownBody, postSchema } from "@estoc/blog";
import { type Browser, chromium, type Locator, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const runtimeMain = fileURLToPath(new URL("../../../explorer/src/main.ts", import.meta.url));
const sampleMain = fileURLToPath(new URL("../../../explorer/src/sample.ts", import.meta.url));
const sampleBody = encodeMarkdownBody("Written on day 1.\n\n- one\n- two");
const longSampleBody = encodeMarkdownBody(
  Array.from({ length: 40 }, (_, at) => `Paragraph ${at + 1} of a post longer than a page.`).join("\n\n"),
);

let builtPages: string;
let browser: Browser;

beforeAll(async () => {
  builtPages = await mkdtemp(join(tmpdir(), "explorer-web-"));
  await build({ root, logLevel: "error", build: { outDir: builtPages } });
  browser = await chromium.launch();
  return async () => {
    await browser.close();
    await rm(builtPages, { recursive: true });
  };
});

/** why: a context of its own, so the page starts with nothing kept of any origin. */
async function openPage(address: string): Promise<Page> {
  const context = await browser.newContext();
  onTestFinished(() => context.close());
  const page = await context.newPage();
  await page.goto(address);
  return page;
}

async function servePages(): Promise<string> {
  const server = await preview({
    root,
    logLevel: "error",
    build: { outDir: builtPages },
    preview: { host: "127.0.0.1", port: 0 },
  });
  onTestFinished(() => server.close());
  const [origin] = server.resolvedUrls?.local ?? [];
  assert.exists(origin);
  return origin;
}

const alertsOf = (page: Page) => page.getByRole("alert").allTextContents();
const queryableIsClosed = "The channel to the store that this browser keeps for this site is closed";

async function generateKey(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Actions" }).click();
  await page.getByRole("link", { name: "Generate Key" }).click();
  await page.getByRole("textbox", { name: "scheme" }).fill("ed25519");
  await page.getByRole("button", { name: "Perform" }).click();
  await expect.poll(() => page.getByRole("heading", { name: "Commits" }).count()).toBe(1);
}

async function showHeldKeys(page: Page): Promise<Locator> {
  await page.getByRole("link", { name: "Held Keys", exact: true }).click();
  await page.getByRole("heading", { name: "Held Keys", exact: true }).waitFor();
  return page.locator("main tbody tr");
}

describe("the page of the store that a browser keeps", () => {
  it("shows the key it had generated once it is loaded again", async () => {
    const page = await openPage(await servePages());
    await generateKey(page);
    const rows = await showHeldKeys(page);
    await expect.poll(() => rows.count()).toBe(1);
    const keys = await rows.allTextContents();

    await page.reload();
    await showHeldKeys(page);
    await expect.poll(() => rows.allTextContents()).toEqual(keys);
  });

  it("says on a second page that the files are open elsewhere, and shows the key of the first there once that is closed and it is loaded again", async () => {
    const origin = await servePages();
    const context = await browser.newContext();
    onTestFinished(() => context.close());
    const first = await context.newPage();
    await first.goto(origin);
    await generateKey(first);

    const second = await context.newPage();
    await second.goto(origin);
    await expect.poll(() => alertsOf(second)).toContainEqual(expect.stringContaining("are open elsewhere"));

    await first.close();
    await second.reload();
    const rows = await showHeldKeys(second);
    await expect.poll(() => rows.count()).toBe(1);
  });

  it("says that the channel to the store is closed where the worker does not load", async () => {
    const context = await browser.newContext();
    onTestFinished(() => context.close());
    await context.route(/\/assets\/worker-[^/]*\.js$/, (route) => route.fulfill({ status: 404 }));
    const page = await context.newPage();
    await page.goto(await servePages());
    await expect.poll(() => alertsOf(page)).toContainEqual(expect.stringContaining(queryableIsClosed));
  });
});

async function startRuntime(database: string): Promise<{ address: string; runtime: ChildProcess }> {
  const runtime = spawn(process.execPath, [runtimeMain, database, builtPages, "0"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  onTestFinished(async () => {
    if (runtime.exitCode === null) await Promise.all([once(runtime, "exit"), runtime.kill()]);
  });
  const [line]: string[] = await once(runtime.stdout.setEncoding("utf8"), "data");
  assert.exists(line);
  const [address] = line.match(/http:\S+/) ?? [];
  assert.exists(address);
  return { address, runtime };
}

async function createFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "explorer-web-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return folder;
}

async function writeSample(): Promise<string> {
  const database = join(await createFolder(), "store.db");
  const sample = spawn(process.execPath, [sampleMain, database], { stdio: "inherit" });
  const [exitCode] = await once(sample, "exit");
  expect(exitCode).toBe(0);
  return database;
}

const readBand = "Read by this page as the body of a post";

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

/** must: call this before the page opens the channel to the runtime. */
async function routeReplies(page: Page): Promise<{ hold(): void; release(): void }> {
  let held: PromiseWithResolvers<void> | undefined;
  await page.routeWebSocket(/./, (socket) => {
    const server = socket.connectToServer();
    server.onMessage(async (message) => {
      await held?.promise;
      socket.send(message);
    });
  });
  return {
    hold() {
      held = Promise.withResolvers();
    },
    release() {
      held?.resolve();
      held = undefined;
    },
  };
}

const isUncovered = (locator: Locator): Promise<boolean> =>
  locator.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const found = document.elementFromPoint(left + width / 2, top + height / 2);
    return found !== null && element.contains(found);
  });

/** why: read before any click, as a click scrolls what it clicks into view. */
async function leftEdgesAfterScrollingFields(page: Page, beside: Locator) {
  const leftOf = () => beside.evaluate((element) => element.getBoundingClientRect().left);
  const before = await leftOf();
  const scrollLeft = await page.locator(".fields").evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
    return element.scrollLeft;
  });
  return { isScrolled: scrollLeft > 0, isInPlace: (await leftOf()) === before };
}

describe("the page of a store that a runtime of the machine holds", () => {
  it("shows the lists of the runtime, and says that the channel is closed once the runtime stops", async () => {
    const { address, runtime } = await startRuntime(join(await createFolder(), "store.db"));
    const page = await openPage(address);
    await expect.poll(() => page.getByRole("link", { name: "Held Keys", exact: true }).count()).toBe(1);

    await Promise.all([once(runtime, "exit"), runtime.kill()]);
    await expect
      .poll(() => alertsOf(page))
      .toContainEqual(expect.stringContaining("The channel to the runtime is closed"));
  });

  it("shows a body in a frame of no origin, as tall as the body and in the style of the page, and not in the page", async () => {
    const { address } = await startRuntime(await writeSample());
    const page = await openPage(address);
    const bandTexts = recordBandTexts(page, readBand);
    await page.goto(`${address}#${sampleBody.link}`);
    expect(await bandTexts).toEqual(["Being read by this page as the body of a post", readBand]);
    const frame = page.frames().find((frame) => frame !== page.mainFrame());
    assert.exists(frame);
    expect(await frame.evaluate(() => Array.from(document.querySelectorAll("li"), (item) => item.textContent))).toEqual(
      ["one", "two"],
    );
    expect(await frame.evaluate(() => origin)).toBe("null");
    const typeOfDocument = () => {
      const style = getComputedStyle(document.documentElement);
      return {
        textBody: style.getPropertyValue("--text-body"),
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
      };
    };
    const typeOfPage = await page.evaluate(typeOfDocument);
    expect(typeOfPage.textBody).not.toBe("");
    expect(await frame.evaluate(typeOfDocument)).toEqual(typeOfPage);
    await expect
      .poll(async () => {
        const bodyHeight = await frame.evaluate(() =>
          Math.ceil(document.documentElement.getBoundingClientRect().height),
        );
        const frameHeight = await page.locator("iframe").evaluate((element) => element.getBoundingClientRect().height);
        return frameHeight - bodyHeight;
      })
      .toBe(0);
    expect(await page.locator(".reading li").count()).toBe(0);
  });

  it("scrolls the fields of a body to their last column in a window 375 wide and leaves the frame of the body in place", async () => {
    const { address } = await startRuntime(await writeSample());
    const page = await openPage("about:blank");
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(`${address}#${sampleBody.link}`);
    await page.getByText(readBand, { exact: true }).waitFor();
    expect(await leftEdgesAfterScrollingFields(page, page.locator("iframe"))).toEqual({
      isScrolled: true,
      isInPlace: true,
    });
  });

  it("scrolls the fields of an action to their last column in a window 375 wide and leaves Perform in place", async () => {
    const { address } = await startRuntime(join(await createFolder(), "store.db"));
    const page = await openPage("about:blank");
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(address);
    await page.getByRole("link", { name: "Actions" }).click();
    await page.getByRole("link", { name: "Generate Key" }).click();
    const perform = page.getByRole("button", { name: "Perform" });
    await perform.waitFor();
    expect(await leftEdgesAfterScrollingFields(page, perform)).toEqual({ isScrolled: true, isInPlace: true });
  });

  it("keeps the reading status in view when advancing from the end of a long list", async () => {
    const { address } = await startRuntime(await writeSample());
    const page = await openPage("about:blank");
    const replies = await routeReplies(page);
    await page.goto(`${address}#${postSchema.link}`);
    await page.locator(".remaining a").click();
    const firstObjects = page.getByText("Objects 1 to 50 of 121");
    await firstObjects.waitFor();
    const next = page.getByRole("link", { name: "Next" });
    await next.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);

    replies.hold();
    await next.click();
    const status = page.getByRole("status");
    await expect.poll(() => status.allTextContents()).toEqual(["Reading the store."]);
    expect(await isUncovered(status)).toBe(true);
    expect(await isUncovered(firstObjects)).toBe(true);

    replies.release();
    await page.getByText("Objects 51 to 100 of 121").waitFor();
    expect(await status.count()).toBe(0);
  });

  it("leaves the links to places where they can be reached and followed while it reads the store", async () => {
    const { address } = await startRuntime(join(await createFolder(), "store.db"));
    const page = await openPage("about:blank");
    await page.setViewportSize({ width: 1500, height: 900 });
    const replies = await routeReplies(page);
    await page.goto(address);
    const schemas = page.getByRole("link", { name: "Schemas" });
    await schemas.waitFor();

    replies.hold();
    await schemas.click();
    const status = page.getByRole("status");
    await expect.poll(() => status.allTextContents()).toEqual(["Reading the store."]);
    await page.keyboard.press("Tab");
    const actions = page.getByRole("link", { name: "Actions" });
    expect(await actions.evaluate((link) => link === document.activeElement)).toBe(true);
    expect(await isUncovered(actions)).toBe(true);
    const statusBox = await status.boundingBox();
    assert.exists(statusBox);
    await page.mouse.click(statusBox.x + statusBox.width / 2, statusBox.y + statusBox.height / 2);
    expect(new URL(page.url()).hash).toBe(await schemas.getAttribute("href"));

    replies.release();
    await page.getByRole("heading", { name: "Schemas" }).waitFor();
  });

  it("goes back to where it was in a body longer than the view", async () => {
    const { address } = await startRuntime(await writeSample());
    const page = await openPage(`${address}#${longSampleBody.link}`);
    const bandTextsOfPage = () => page.locator(".reading .band").allTextContents();
    await expect.poll(bandTextsOfPage).toEqual([readBand]);
    const bottom = await page.evaluate(() => {
      scrollTo(0, document.documentElement.scrollHeight);
      return scrollY;
    });
    expect(bottom).toBeGreaterThan(0);
    await page.locator("h2:has-text('Linked from') + section a").first().click();
    await expect.poll(bandTextsOfPage).toEqual(["Read by this page as a post", readBand]);
    await page.goBack();
    await expect.poll(bandTextsOfPage).toEqual([readBand]);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(bottom);
  });
});
