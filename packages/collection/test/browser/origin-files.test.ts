import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { OriginFileSystem } from "@estoc/store/wasm";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import type { Put, PutBeside } from "./page/calls.ts";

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

const putAndReadHeldTexts = (page: Page, ...puts: Put[]) =>
  page.evaluate((puts) => globalThis.putAndReadHeldTexts(puts), puts);

const putAndReadTextsBeside = (page: Page, putBeside: PutBeside) =>
  page.evaluate((putBeside) => globalThis.putAndReadTextsBeside(putBeside), putBeside);

async function leaveRoomFor(spareByteCount: number, page: Page): Promise<{ liftLimit(): Promise<void> }> {
  const browserSession = await page.context().newCDPSession(page);
  const { origin } = new URL(page.url());
  const { usage } = await browserSession.send("Storage.getUsageAndQuota", { origin });
  await browserSession.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: usage + spareByteCount });
  return {
    liftLimit: async () => {
      await browserSession.send("Storage.overrideQuotaForOrigin", { origin });
    },
  };
}

describe.each(["opfs", "opfs-sahpool"] as const)("a backend in the files of an origin that %s keeps", (medium) => {
  it("holds what was put before the page was loaded again", async () => {
    const [page] = await openPagesFor(medium, 1);
    assert.exists(page);
    expect(await putAndReadHeldTexts(page, { medium, texts: ["one", "two"] })).toEqual([["one", "two"]]);
    await page.reload();
    expect(await putAndReadHeldTexts(page, { medium, texts: ["three"] })).toEqual([["one", "two", "three"]]);
  });

  it("holds apart from one in another directory what each was put as the worker opened both", async () => {
    const [page] = await openPagesFor(medium, 1);
    assert.exists(page);
    const inEach = (texts: readonly (readonly string[])[]) =>
      putAndReadHeldTexts(
        page,
        { medium, texts: texts[0] ?? [] },
        { medium, directory: "/other", texts: texts[1] ?? [] },
      );
    expect(await inEach([["one"], ["two"]])).toEqual([["one"], ["two"]]);
    await page.reload();
    expect(await inEach([])).toEqual([["one"], ["two"]]);
  });
});

describe.each(["opfs", "opfs-sahpool"] as const)(
  "a database asked of a directory that %s keeps, once the blobs in it are open",
  (medium) => {
    it("is attached to their connection, and holds what was put before the page was loaded again", async () => {
      const [page] = await openPagesFor(medium, 1);
      assert.exists(page);
      const beside = { medium, databaseName: "beside" };
      expect(await putAndReadHeldTexts(page, { medium, texts: ["held"] })).toEqual([["held"]]);
      expect(await putAndReadTextsBeside(page, { ...beside, texts: ["one", "two"] })).toEqual(["one", "two"]);
      await page.reload();
      expect(await putAndReadTextsBeside(page, { ...beside, texts: ["three"] })).toEqual(["one", "two", "three"]);
      expect(await putAndReadHeldTexts(page, { medium, texts: [] })).toEqual([["held"]]);
    });
  },
);

describe("a backend in the files of an origin that opfs keeps", () => {
  it("holds what it and that of another page put at the same time", async () => {
    const pages = await openPagesFor("opfs", 2);
    const textsOfEach = pages.map((_, page) => Array.from({ length: 12 }, (_, text) => `${text} of page ${page}`));
    await Promise.all(
      pages.map((page, at) => putAndReadHeldTexts(page, { medium: "opfs", texts: textsOfEach[at] ?? [] })),
    );
    for (const page of pages) {
      const [heldTexts] = await putAndReadHeldTexts(page, { medium: "opfs", texts: [] });
      expect(new Set(heldTexts)).toEqual(new Set(textsOfEach.flat()));
    }
  });

  it("holds what was put in it as the worker opened it and one in memory at the same time", async () => {
    const [page] = await openPagesFor("opfs", 1);
    assert.exists(page);
    expect(
      await putAndReadHeldTexts(page, { medium: "opfs", texts: ["kept"] }, { medium: "memory", texts: ["passing"] }),
    ).toEqual([["kept"], ["passing"]]);
  });
});

describe("a backend in the files of an origin that opfs-sahpool keeps", () => {
  it("is not opened in a second page until the first is closed and the second is loaded again", async () => {
    const [first, second] = await openPagesFor("opfs-sahpool", 2);
    assert.exists(first);
    assert.exists(second);
    expect(await putAndReadHeldTexts(first, { medium: "opfs-sahpool", texts: ["one"] })).toEqual([["one"]]);
    await expect(putAndReadHeldTexts(second, { medium: "opfs-sahpool", texts: [] })).rejects.toThrow(
      "are open elsewhere",
    );
    await first.close();
    await second.reload();
    expect(await putAndReadHeldTexts(second, { medium: "opfs-sahpool", texts: [] })).toEqual([["one"]]);
  });

  it("is opened again where the origin has no room for another file", async () => {
    const medium = "opfs-sahpool";
    const [earlier, later] = await openPagesFor(medium, 2);
    assert.exists(earlier);
    assert.exists(later);
    await putAndReadHeldTexts(earlier, { medium, texts: ["kept"] });
    await earlier.close();
    await later.waitForFunction(async () => (await navigator.locks.query()).held?.length === 0);
    await leaveRoomFor(512, later);
    expect(await putAndReadHeldTexts(later, { medium, texts: [] })).toEqual([["kept"]]);
  });

  const lacksOfRoom = [
    { neededRoom: "the files of its pool", keptTexts: [], fileNamePrefix: "", spareByteCount: 1, failure: "quota" },
    {
      neededRoom: "the files a store names beside those another kept",
      keptTexts: ["kept"],
      fileNamePrefix: "another-",
      spareByteCount: 512,
      failure: "No space available",
    },
    {
      neededRoom: "its tables",
      keptTexts: [],
      fileNamePrefix: "",
      spareByteCount: 32 * 1024,
      failure: "SQLITE_IOERR",
    },
  ];

  async function pagesOnceEarlierKept(keptTexts: readonly string[], pageCount: number): Promise<Page[]> {
    const [earlier, ...pages] = await openPagesFor("opfs-sahpool", pageCount + 1);
    assert.exists(earlier);
    if (keptTexts.length > 0) await putAndReadHeldTexts(earlier, { medium: "opfs-sahpool", texts: keptTexts });
    await earlier.close();
    await pages[0]?.waitForFunction(async () => (await navigator.locks.query()).held?.length === 0);
    return pages;
  }

  it.each(lacksOfRoom)(
    "is opened in a second page while the first, where the origin had no room for $neededRoom, stays",
    async ({ keptTexts, fileNamePrefix, spareByteCount, failure }) => {
      const medium = "opfs-sahpool";
      const [first, second] = await pagesOnceEarlierKept(keptTexts, 2);
      assert.exists(first);
      assert.exists(second);
      const { liftLimit } = await leaveRoomFor(spareByteCount, first);
      await expect(putAndReadHeldTexts(first, { medium, fileNamePrefix, texts: [] })).rejects.toThrow(failure);
      await liftLimit();
      expect(await putAndReadHeldTexts(second, { medium, texts: ["one"] })).toEqual([[...keptTexts, "one"]]);
    },
  );

  it.each(lacksOfRoom)(
    "is opened in the page where the origin had no room for $neededRoom, once it has",
    async ({ keptTexts, fileNamePrefix, spareByteCount, failure }) => {
      const medium = "opfs-sahpool";
      const [page] = await pagesOnceEarlierKept(keptTexts, 1);
      assert.exists(page);
      const { liftLimit } = await leaveRoomFor(spareByteCount, page);
      await expect(putAndReadHeldTexts(page, { medium, fileNamePrefix, texts: [] })).rejects.toThrow(failure);
      await liftLimit();
      expect(await putAndReadHeldTexts(page, { medium, fileNamePrefix, texts: ["one"] })).toEqual([["one"]]);
    },
  );
});
