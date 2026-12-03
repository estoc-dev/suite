import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import type { OriginFileSystem } from "../../src/wasm.ts";

const root = fileURLToPath(new URL("./page", import.meta.url));

let builtPage: string;
let browser: Browser;

beforeAll(async () => {
  builtPage = await mkdtemp(join(tmpdir(), "store-"));
  await build({ root, logLevel: "error", build: { outDir: builtPage } });
  browser = await chromium.launch();
  return async () => {
    await browser.close();
    await rm(builtPage, { recursive: true });
  };
});

const headersFor: Readonly<Record<OriginFileSystem, Readonly<Record<string, string>>>> = {
  opfs: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
  "opfs-sahpool": {},
};

/** why: a context of its own, so its pages start with nothing kept of any origin. */
async function openContext(): Promise<BrowserContext> {
  const context = await browser.newContext();
  onTestFinished(() => context.close());
  return context;
}

async function openPagesFor(fileSystem: OriginFileSystem, pageCount: number): Promise<Page[]> {
  const server = await preview({
    root,
    logLevel: "error",
    build: { outDir: builtPage },
    preview: { host: "127.0.0.1", port: 0, headers: { ...headersFor[fileSystem] } },
  });
  onTestFinished(() => server.close());
  const [origin] = server.resolvedUrls?.local ?? [];
  assert.exists(origin);
  const context = await openContext();
  return Promise.all(
    Array.from({ length: pageCount }, async () => {
      const page = await context.newPage();
      await page.goto(origin);
      return page;
    }),
  );
}

const heldTextsAfterPutting = (page: Page, fileSystem: OriginFileSystem, ...texts: string[]) =>
  page.evaluate((call) => globalThis.heldTextsAfterPutting(call), { fileSystem, texts });

describe.each(["opfs", "opfs-sahpool"] as const)("a backend in the files of an origin that %s keeps", (fileSystem) => {
  it("holds what was put before the page was loaded again", async () => {
    const [page] = await openPagesFor(fileSystem, 1);
    assert.exists(page);
    expect(await heldTextsAfterPutting(page, fileSystem, "one", "two")).toEqual(["one", "two"]);
    await page.reload();
    expect(await heldTextsAfterPutting(page, fileSystem, "three")).toEqual(["one", "two", "three"]);
  });
});

describe("a backend in the files of an origin that opfs keeps", () => {
  it("holds what it and that of another page put at the same time", async () => {
    const pages = await openPagesFor("opfs", 2);
    const textsOfEach = pages.map((_, page) => Array.from({ length: 12 }, (_, text) => `${text} of page ${page}`));
    await Promise.all(pages.map((page, at) => heldTextsAfterPutting(page, "opfs", ...(textsOfEach[at] ?? []))));
    for (const page of pages)
      expect(new Set(await heldTextsAfterPutting(page, "opfs"))).toEqual(new Set(textsOfEach.flat()));
  });
});

describe("a backend in the files of an origin that opfs-sahpool keeps", () => {
  it("is not opened in a second page until the first is closed and the second is loaded again", async () => {
    const [first, second] = await openPagesFor("opfs-sahpool", 2);
    assert.exists(first);
    assert.exists(second);
    expect(await heldTextsAfterPutting(first, "opfs-sahpool", "one")).toEqual(["one"]);
    await expect(heldTextsAfterPutting(second, "opfs-sahpool")).rejects.toThrow("are open elsewhere");
    await first.close();
    await second.reload();
    expect(await heldTextsAfterPutting(second, "opfs-sahpool")).toEqual(["one"]);
  });
});
