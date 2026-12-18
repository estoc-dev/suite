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

function sandboxedFrameIn(page: Page): Frame {
  const [frame] = page.frames().filter((frame) => frame !== page.mainFrame());
  assert.exists(frame);
  return frame;
}

const dividendsReceivedIn = (page: Page) => sandboxedFrameIn(page).evaluate(() => globalThis.dividendsReceived);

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
    await expect.poll(() => dividendsReceivedIn(page)).toEqual([4]);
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
    await expect.poll(() => dividendsReceivedIn(page)).toEqual([4]);
    await sandboxedFrameIn(page).evaluate(() => void setTimeout(() => location.reload()));
    expect(await page.evaluate(() => globalThis.waitingCallOutcome)).toBe(closedBeforeReply);
    expect(await page.evaluate(() => globalThis.halveInFrame(8).catch(String))).toBe(closedBeforeReply);
    expect(await dividendsReceivedIn(page)).toEqual([]);
  });

  it("give a call made before the frame was removed to no document that the frame loads once it is put back", async () => {
    const page = await openPage();
    const outcomes = await page.evaluate(async () => {
      globalThis.openSandboxedFrame();
      const callBeforeRemoval = globalThis.halveInFrame(12).catch(String);
      globalThis.removeSandboxedFrame();
      globalThis.openSandboxedFrame();
      return [await callBeforeRemoval, await globalThis.halveInFrame(14)];
    });
    expect(outcomes).toEqual([closedBeforeReply, 7]);
    expect(await dividendsReceivedIn(page)).toEqual([14]);
  });
});
