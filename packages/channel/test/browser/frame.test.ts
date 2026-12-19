import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Frame, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished } from "vitest";

const root = fileURLToPath(new URL("./page", import.meta.url));

let builtPage: string;
let browser: Browser;

beforeAll(async () => {
  builtPage = await mkdtemp(join(tmpdir(), "channel-"));
  await build({
    root,
    logLevel: "error",
    build: { outDir: builtPage, rolldownOptions: { input: [join(root, "index.html"), join(root, "frame.html")] } },
  });
  browser = await chromium.launch();
  return async () => {
    await browser.close();
    await rm(builtPage, { recursive: true });
  };
});

async function openPage(): Promise<Page> {
  const server = await preview({
    root,
    logLevel: "error",
    build: { outDir: builtPage },
    // why: a sandboxed frame has an origin of its own, and loads its script only from a server that allows any.
    preview: { host: "127.0.0.1", port: 0, cors: true },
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

function findSandboxedFrame(page: Page): Frame {
  const [frame] = page.frames().filter((frame) => frame !== page.mainFrame());
  assert.exists(frame);
  return frame;
}

const readDividends = (page: Page) => findSandboxedFrame(page).evaluate(() => globalThis.dividendsReceived);

const closedBeforeReply = "Error: the channel closed before the reply";

describe("the channels to a sandboxed frame", () => {
  it("carry the calls of a caller to the service that the frame has for its name", async () => {
    const page = await openPage();
    const half = await page.evaluate(() => {
      globalThis.openSandboxedFrame();
      return globalThis.halveInFrame(6);
    });
    expect(half).toBe(3);
  });

  it("close once the frame is removed, which fails a call that its document is serving", async () => {
    const page = await openPage();
    await page.evaluate(() => {
      globalThis.openSandboxedFrame();
      globalThis.waitInFrame(4);
    });
    await expect.poll(() => readDividends(page)).toEqual([4]);
    const outcome = await page.evaluate(() => {
      globalThis.removeSandboxedFrame();
      return globalThis.waitingCallOutcome;
    });
    expect(outcome).toBe(closedBeforeReply);
  });

  it("close once the frame loads another document, which is given none of the calls made before or after", async () => {
    const page = await openPage();
    await page.evaluate(() => {
      globalThis.openSandboxedFrame();
      globalThis.waitInFrame(4);
    });
    await expect.poll(() => readDividends(page)).toEqual([4]);
    await findSandboxedFrame(page).evaluate(() => void setTimeout(() => location.reload()));
    expect(await page.evaluate(() => globalThis.waitingCallOutcome)).toBe(closedBeforeReply);
    expect(await page.evaluate(() => globalThis.halveInFrame(8).catch(String))).toBe(closedBeforeReply);
    expect(await readDividends(page)).toEqual([]);
  });

  it("close once the frame is removed before it loads, which fails a call that no document took", async () => {
    const page = await openPage();
    const outcome = await page.evaluate(() => {
      globalThis.openSandboxedFrame();
      const call = globalThis.halveInFrame(12).catch(String);
      globalThis.removeSandboxedFrame();
      return call;
    });
    expect(outcome).toBe(closedBeforeReply);
  });

  it("stay open when a frame that was removed before theirs was opened is removed again", async () => {
    const page = await openPage();
    const half = await page.evaluate(() => {
      const earlierFrame = globalThis.openSandboxedFrame();
      earlierFrame.remove();
      globalThis.openSandboxedFrame();
      earlierFrame.remove();
      return globalThis.halveInFrame(14);
    });
    expect(half).toBe(7);
    expect(await readDividends(page)).toEqual([14]);
  });
});

describe("a serving frame", () => {
  it("is known to have loaded another document once it has, and not while it holds the first", async () => {
    const page = await openPage();
    await page.evaluate(() => {
      globalThis.openSandboxedFrame();
      globalThis.waitInFrame(4);
    });
    await expect.poll(() => readDividends(page)).toEqual([4]);
    const findLatestDocument = () =>
      page.evaluate(() =>
        Promise.race([
          globalThis.waitUntilSandboxedFrameLoadsAnotherDocument().then(() => "another"),
          new Promise((resolve) => setTimeout(() => resolve("the first"))),
        ]),
      );
    expect(await findLatestDocument()).toBe("the first");
    await findSandboxedFrame(page).evaluate(() => void setTimeout(() => location.reload()));
    await page.evaluate(() => globalThis.waitUntilSandboxedFrameLoadsAnotherDocument());
    expect(await findLatestDocument()).toBe("another");
  });
});
