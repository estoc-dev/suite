import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Frame, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { sandboxFrameScript } from "../../src/vite.ts";

const root = fileURLToPath(new URL("./page", import.meta.url));
const frameModulePath = fileURLToPath(new URL("./page/frame.ts", import.meta.url));

let builtPage: string;
let browser: Browser;

beforeAll(async () => {
  builtPage = await mkdtemp(join(tmpdir(), "sandbox-frame-"));
  await build({
    root,
    logLevel: "error",
    plugins: [sandboxFrameScript(frameModulePath)],
    build: { outDir: builtPage },
  });
  browser = await chromium.launch();
  return async () => {
    await browser.close();
    await rm(builtPage, { recursive: true });
  };
});

interface OpenPage {
  readonly page: Page;
  readonly origin: string;
  readonly requestedPaths: readonly string[];
}

async function openPage(): Promise<OpenPage> {
  const server = await preview({
    root,
    logLevel: "error",
    build: { outDir: builtPage },
    preview: { host: "127.0.0.1", port: 0 },
  });
  onTestFinished(() => server.close());
  const [origin] = server.resolvedUrls?.local ?? [];
  assert.exists(origin);
  const requestedPaths: string[] = [];
  // why: the server answers a path that it has no file for with the page, and names the page as the path by then.
  server.httpServer.prependListener("request", ({ url }) => requestedPaths.push(url ?? ""));
  const context = await browser.newContext();
  onTestFinished(() => context.close());
  const page = await context.newPage();
  await page.goto(origin);
  return { page, origin, requestedPaths };
}

function findSandboxFrame(page: Page): Frame {
  const [frame] = page.frames().filter((frame) => frame !== page.mainFrame());
  assert.exists(frame);
  return frame;
}

function findHeightOnceFrameIsAsTallAsBody(page: Page): Promise<number> {
  return vi.waitFor(async () => {
    const bodyHeight = await findSandboxFrame(page).evaluate(() =>
      Math.ceil(document.documentElement.getBoundingClientRect().height),
    );
    const frameHeight = await page.locator("iframe").evaluate((frame) => frame.getBoundingClientRect().height);
    expect(frameHeight).toBe(bodyHeight);
    return frameHeight;
  });
}

async function showMarkupInAnotherSandboxFrame(page: Page): Promise<void> {
  await page.evaluate(() => {
    globalThis.openAnotherSandboxFrame();
    return globalThis.showMarkup("<p>Another post</p>");
  });
  expect(await findSandboxFrame(page).evaluate(() => document.body.innerHTML)).toBe("<p>Another post</p>");
}

const paragraph = "A key signs for its holder, and whoever reads what it signed sees which key that was.";

describe("a sandbox frame", () => {
  it("lays out a body in a document of no origin, and is made as tall as that", async () => {
    const { page } = await openPage();
    await page.evaluate(() => globalThis.showMarkup("<h2>Identity</h2><p>A key signs for its holder.</p>"));
    const frame = findSandboxFrame(page);
    expect(await frame.evaluate(() => document.body.innerHTML)).toBe(
      "<h2>Identity</h2><p>A key signs for its holder.</p>",
    );
    expect(await frame.evaluate(() => origin)).toBe("null");
    await findHeightOnceFrameIsAsTallAsBody(page);
  });

  it("is as tall as the body by the time the body is shown, though it is out of view", async () => {
    const { page } = await openPage();
    const { frameTop, frameHeight } = await page.evaluate(async (markup) => {
      document.body.style.paddingTop = `${2 * innerHeight}px`;
      await globalThis.showMarkup(markup);
      const frame = document.querySelector("iframe")?.getBoundingClientRect();
      return { frameTop: (frame?.top ?? 0) - innerHeight, frameHeight: frame?.height };
    }, `<p>${paragraph}</p>`.repeat(12));
    expect(frameTop).toBeGreaterThan(0);
    const bodyHeight = await findSandboxFrame(page).evaluate(() =>
      Math.ceil(document.documentElement.getBoundingClientRect().height),
    );
    expect(bodyHeight).toBeGreaterThan(150);
    expect(frameHeight).toBe(bodyHeight);
  });

  it("is made taller as the body takes more lines in a narrower page", async () => {
    const { page } = await openPage();
    await page.setViewportSize({ width: 800, height: 600 });
    await page.evaluate((paragraph) => globalThis.showMarkup(`<p>${paragraph}</p>`), paragraph);
    const heightInWidePage = await findHeightOnceFrameIsAsTallAsBody(page);
    await page.setViewportSize({ width: 200, height: 600 });
    expect(await findHeightOnceFrameIsAsTallAsBody(page)).toBeGreaterThan(heightInWidePage);
  });

  it("is made as tall as a body that gives the document room above and below it, and as the next that gives none", async () => {
    const { page } = await openPage();
    await page.evaluate((paragraph) => globalThis.showMarkup(`<p>${paragraph}</p>`), paragraph);
    const heightWithNoRoom = await findHeightOnceFrameIsAsTallAsBody(page);
    await page.evaluate(
      (paragraph) => globalThis.showMarkup(`<style>html { padding-block: 24px }</style><p>${paragraph}</p>`),
      paragraph,
    );
    expect(await findHeightOnceFrameIsAsTallAsBody(page)).toBe(heightWithNoRoom + 48);
    await page.evaluate((paragraph) => globalThis.showMarkup(`<p>${paragraph}</p>`), paragraph);
    expect(await findHeightOnceFrameIsAsTallAsBody(page)).toBe(heightWithNoRoom);
  });

  it("runs no inline handler in the markup of a body", async () => {
    const { page } = await openPage();
    await page.evaluate(() => globalThis.showMarkup(`<button onclick="document.title = 'run'">Run</button>`));
    const frame = findSandboxFrame(page);
    await frame.getByRole("button", { name: "Run" }).click();
    expect(await frame.evaluate(() => document.title)).toBe("");
  });

  it("sends no request for an image that a body names, and is as tall as the text that stands for it", async () => {
    const { page, origin, requestedPaths } = await openPage();
    await page.setViewportSize({ width: 200, height: 600 });
    await page.evaluate(
      ([paragraph, origin]) => globalThis.showMarkup(`<p><img alt="${paragraph}" src="${origin}chart.png" /></p>`),
      [paragraph, origin],
    );
    await findSandboxFrame(page).waitForFunction(() => [...document.images].every((image) => image.complete));
    await findHeightOnceFrameIsAsTallAsBody(page);
    expect(requestedPaths).not.toContain("/chart.png");
  });

  it("opens a link that the reader follows in a page of its own, and goes on to show the next body", async () => {
    const { page, origin, requestedPaths } = await openPage();
    const article = `${origin}article`;
    await page.evaluate((article) => globalThis.showMarkup(`<a href="${article}">Read more</a>`), article);
    const frame = findSandboxFrame(page);
    expect(requestedPaths).not.toContain("/article");
    const [articlePage] = await Promise.all([
      page.context().waitForEvent("page"),
      frame.getByRole("link", { name: "Read more" }).click(),
    ]);
    await articlePage.waitForLoadState();
    expect(articlePage.url()).toBe(article);
    expect(await articlePage.evaluate(() => origin)).toBe(new URL(origin).origin);
    expect(frame.url()).toBe("about:srcdoc");
    await page.evaluate(() => globalThis.showMarkup("<p>A key signs for its holder.</p>"));
    expect(await findSandboxFrame(page).evaluate(() => document.body.innerHTML)).toBe(
      "<p>A key signs for its holder.</p>",
    );
  });

  it("sends no request as a link takes the frame itself to its address, and goes on to show the next body", async () => {
    const { page, origin, requestedPaths } = await openPage();
    await page.evaluate(
      (article) => globalThis.showMarkup(`<a href="${article}" target="_self">Read more</a>`),
      `${origin}article`,
    );
    const frame = findSandboxFrame(page);
    await frame.getByRole("link", { name: "Read more" }).click();
    await vi.waitFor(() => expect(frame.url()).not.toBe("about:srcdoc"));
    expect(requestedPaths).not.toContain("/article");
    expect(page.context().pages()).toHaveLength(1);
    await page.evaluate(() => globalThis.showMarkup("<p>A key signs for its holder.</p>"));
    expect(await findSandboxFrame(page).evaluate(() => document.body.innerHTML)).toBe(
      "<p>A key signs for its holder.</p>",
    );
  });

  it("shows a body right after one whose markup takes the frame elsewhere at once", async () => {
    const { page, origin, requestedPaths } = await openPage();
    await page.evaluate(async (article) => {
      // why: the frame can leave the document of the body before the page is told its height, which fails the
      // show of that body.
      await globalThis
        .showMarkup(`<meta http-equiv="refresh" content="0; url=${article}" /><p>Old post</p>`)
        .catch(() => {});
      await globalThis.showMarkup("<p>New post</p>");
    }, `${origin}article`);
    expect(await findSandboxFrame(page).evaluate(() => document.body.innerHTML)).toBe("<p>New post</p>");
    expect(requestedPaths).not.toContain("/article");
  });

  it("goes on showing a body past the time at which the one before it was to take the frame elsewhere", async () => {
    const { page, origin, requestedPaths } = await openPage();
    await page.evaluate(async (article) => {
      await globalThis.showMarkup(`<meta http-equiv="refresh" content="1; url=${article}" /><p>Old post</p>`);
      await globalThis.showMarkup("<p>New post</p>");
    }, `${origin}article`);
    const frame = findSandboxFrame(page);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(findSandboxFrame(page)).toBe(frame);
    expect(await frame.evaluate(() => document.body.innerHTML)).toBe("<p>New post</p>");
    expect(requestedPaths).not.toContain("/article");
  });

  it("turns down what is dragged over it, and takes no drop", async () => {
    const { page } = await openPage();
    await page.evaluate(() => globalThis.showMarkup("<p>A key signs for its holder.</p>"));
    const dragEvents = await findSandboxFrame(page).evaluateHandle(() => {
      const events: string[] = [];
      addEventListener("dragover", (event) =>
        events.push(event.defaultPrevented && event.dataTransfer?.dropEffect === "none" ? "turned down" : "taken"),
      );
      addEventListener("drop", () => events.push("dropped"));
      return events;
    });
    const box = await page.locator("iframe").boundingBox();
    assert.exists(box);
    const client = await page.context().newCDPSession(page);
    const drag = {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      data: { items: [{ mimeType: "text/plain", data: paragraph }], dragOperationsMask: 1 },
    };
    for (const type of ["dragEnter", "dragOver", "drop"] as const)
      await client.send("Input.dispatchDragEvent", { type, ...drag });
    expect(new Set(await dragEvents.jsonValue())).toEqual(new Set(["turned down"]));
  });

  it("fails to show a body of a schema it has no reading for, and clears the one before it", async () => {
    const { page } = await openPage();
    await page.evaluate(() => globalThis.showMarkup("<p>A key signs for its holder.</p>"));
    const outcome = await page.evaluate(() => globalThis.showPlainBody("plain").catch(String));
    expect(outcome).toMatch(/^Error: .+ is not a schema read here$/);
    expect(await findSandboxFrame(page).evaluate(() => document.body.innerHTML)).toBe("");
  });

  it("leaves nothing in the page once it is removed", async () => {
    const { page } = await openPage();
    const elementCounts = await page.evaluate(async () => {
      const before = document.body.childElementCount;
      await globalThis.showMarkup("<p>A key signs for its holder.</p>");
      globalThis.removeSandboxFrame();
      return { before, after: document.body.childElementCount };
    });
    expect(elementCounts.after).toBe(elementCounts.before);
  });

  it("fails to show a body once it is removed, and leaves no frame for it in the page", async () => {
    const { page } = await openPage();
    await page.evaluate(() => globalThis.showMarkup("<p>A key signs for its holder.</p>"));
    const outcome = await page.evaluate(() => {
      globalThis.removeSandboxFrame();
      return globalThis.showMarkup("<p>New post</p>").then(
        () => "shown",
        () => "failed",
      );
    });
    expect(outcome).toBe("failed");
    expect(await page.locator("iframe").count()).toBe(0);
    await showMarkupInAnotherSandboxFrame(page);
  });

  it("fails the showing of a body that is under way as it is removed, and leaves no frame for it in the page", async () => {
    const { page } = await openPage();
    const outcome = await page.evaluate(() => {
      const showing = globalThis.showMarkup("<p>A key signs for its holder.</p>");
      globalThis.removeSandboxFrame();
      return showing.then(
        () => "shown",
        () => "failed",
      );
    });
    expect(outcome).toBe("failed");
    expect(await page.locator("iframe").count()).toBe(0);
    await showMarkupInAnotherSandboxFrame(page);
  });
});
