import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Page } from "playwright";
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

describe("the channel to a sandboxed frame", () => {
  it("carries the calls of a caller to the service that the frame has for its name", async () => {
    const page = await openPage();
    expect(await page.evaluate(() => globalThis.halveInSandboxedFrame(6))).toBe(3);
  });

  it("closes once the frame is removed, which fails the calls made before", async () => {
    const page = await openPage();
    expect(await page.evaluate(() => globalThis.failCallWaitingInRemovedFrame())).toBe(
      "Error: the channel closed before the reply",
    );
  });
});
