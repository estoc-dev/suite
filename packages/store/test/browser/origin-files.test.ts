import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import type { Attachment, Put, PutBeside } from "./page/calls.ts";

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

/** why: a context of its own, so its pages start with nothing kept of any origin. */
async function openContext(): Promise<BrowserContext> {
  const context = await browser.newContext();
  onTestFinished(() => context.close());
  return context;
}

async function openPages(pageCount: number): Promise<Page[]> {
  const server = await preview({
    root,
    logLevel: "error",
    build: { outDir: builtPage },
    preview: { host: "127.0.0.1", port: 0 },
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

async function openPage(): Promise<Page> {
  const [page] = await openPages(1);
  assert.exists(page);
  return page;
}

const medium = "directory";

const putAndReadHeldTexts = (page: Page, ...puts: Put[]) =>
  page.evaluate((puts) => globalThis.putAndReadHeldTexts(puts), puts);

const putAndReadTextsBeside = (page: Page, putBeside: PutBeside) =>
  page.evaluate((putBeside) => globalThis.putAndReadTextsBeside(putBeside), putBeside);

const attachAcross = (page: Page, attachment: Attachment) =>
  page.evaluate((attachment) => globalThis.attachAcross(attachment), attachment);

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

async function pagesOnceEarlierKept(keptTexts: readonly string[], pageCount: number): Promise<Page[]> {
  const [earlier, ...pages] = await openPages(pageCount + 1);
  assert.exists(earlier);
  if (keptTexts.length > 0) await putAndReadHeldTexts(earlier, { medium, texts: keptTexts });
  await earlier.close();
  await pages[0]?.waitForFunction(async () => (await navigator.locks.query()).held?.length === 0);
  return pages;
}

describe("a backend in a directory of an origin", () => {
  it("holds what was put before the page was loaded again", async () => {
    const page = await openPage();
    expect(await putAndReadHeldTexts(page, { medium, texts: ["one", "two"] })).toEqual([["one", "two"]]);
    await page.reload();
    expect(await putAndReadHeldTexts(page, { medium, texts: ["three"] })).toEqual([["one", "two", "three"]]);
  });

  it("holds apart from one in another directory what each was put as the worker opened both", async () => {
    const page = await openPage();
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

  it("holds what was put in it as the worker opened it and one in memory at the same time", async () => {
    const page = await openPage();
    expect(
      await putAndReadHeldTexts(page, { medium, texts: ["kept"] }, { medium: "memory", texts: ["passing"] }),
    ).toEqual([["kept"], ["passing"]]);
  });

  it("is not opened in a second page until the first is closed and the second is loaded again", async () => {
    const [first, second] = await openPages(2);
    assert.exists(first);
    assert.exists(second);
    expect(await putAndReadHeldTexts(first, { medium, texts: ["one"] })).toEqual([["one"]]);
    await expect(putAndReadHeldTexts(second, { medium, texts: [] })).rejects.toThrow("are open elsewhere");
    await first.close();
    await second.reload();
    expect(await putAndReadHeldTexts(second, { medium, texts: [] })).toEqual([["one"]]);
  });

  it("is opened again where the origin has no room for another file", async () => {
    const [page] = await pagesOnceEarlierKept(["kept"], 1);
    assert.exists(page);
    await leaveRoomFor(512, page);
    expect(await putAndReadHeldTexts(page, { medium, texts: [] })).toEqual([["kept"]]);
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
      neededRoom: "the table of its blobs",
      keptTexts: [],
      fileNamePrefix: "",
      spareByteCount: 32 * 1024,
      failure: /\bblobs: .*SQLITE_IOERR/,
    },
    {
      neededRoom: "the tables beside its blobs",
      keptTexts: [],
      fileNamePrefix: "",
      spareByteCount: 80 * 1024,
      failure: /\btables: .*SQLITE_IOERR/,
    },
  ];

  it.each(lacksOfRoom)(
    "is opened in a second page while the first, where the origin had no room for $neededRoom, stays",
    async ({ keptTexts, fileNamePrefix, spareByteCount, failure }) => {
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
      const [page] = await pagesOnceEarlierKept(keptTexts, 1);
      assert.exists(page);
      const { liftLimit } = await leaveRoomFor(spareByteCount, page);
      await expect(putAndReadHeldTexts(page, { medium, fileNamePrefix, texts: [] })).rejects.toThrow(failure);
      await liftLimit();
      expect(await putAndReadHeldTexts(page, { medium, fileNamePrefix, texts: ["one"] })).toEqual([["one"]]);
    },
  );
});

describe("clearing a directory of an origin", () => {
  const clear = (page: Page) => page.evaluate(() => globalThis.clearDirectory("/store"));

  it("deletes what a worker of the page put there and in no other, once the worker ended", async () => {
    const page = await openPage();
    await putAndReadHeldTexts(page, { medium, texts: ["one"] }, { medium, directory: "/other", texts: ["two"] });
    await page.evaluate(() => globalThis.endWorker());
    await clear(page);
    await page.reload();
    expect(await putAndReadHeldTexts(page, { medium, texts: [] }, { medium, directory: "/other", texts: [] })).toEqual([
      [],
      ["two"],
    ]);
  });

  it("waits for a second page that has the files open to be closed", async () => {
    const [first, second] = await openPages(2);
    assert.exists(first);
    assert.exists(second);
    await putAndReadHeldTexts(second, { medium, texts: ["one"] });
    const clearing = clear(first);
    await first.waitForFunction(async () => (await navigator.locks.query()).pending?.length === 1);
    expect(await putAndReadHeldTexts(second, { medium, texts: ["two"] })).toEqual([["one", "two"]]);
    await second.close();
    await clearing;
    expect(await putAndReadHeldTexts(first, { medium, texts: [] })).toEqual([[]]);
  });
});

describe("a third database of a directory of an origin", () => {
  it("is attached to the connection of the blobs, and holds what was put before the page was loaded again", async () => {
    const page = await openPage();
    expect(await putAndReadTextsBeside(page, { heldTexts: ["held"], besideTexts: ["one", "two"] })).toEqual([
      ["held"],
      ["one", "two"],
    ]);
    await page.reload();
    expect(await putAndReadTextsBeside(page, { heldTexts: [], besideTexts: ["three"] })).toEqual([
      ["held"],
      ["one", "two", "three"],
    ]);
  });
});

describe("a connection opened in a directory of an origin", () => {
  it("attaches no database of another, which a second page opens while the first stays", async () => {
    const [first, second] = await openPages(2);
    assert.exists(first);
    assert.exists(second);
    await expect(attachAcross(first, { connection: { medium }, directory: "/other" })).rejects.toThrow(
      "the connection was not opened in it",
    );
    expect(await putAndReadHeldTexts(first, { medium, texts: ["one"] })).toEqual([["one"]]);
    expect(await putAndReadHeldTexts(second, { medium, directory: "/other", texts: ["two"] })).toEqual([["two"]]);
  });
});

describe("a connection opened on a database in memory", () => {
  it("attaches no database of a directory of an origin, which is opened after", async () => {
    const page = await openPage();
    await expect(attachAcross(page, { connection: { medium: "memory" }, directory: "/store" })).rejects.toThrow(
      "the connection was not opened in it",
    );
    expect(await putAndReadHeldTexts(page, { medium, texts: ["one"] })).toEqual([["one"]]);
  });
});

describe("the SQLite of a worker", () => {
  async function countWasmRequestsOf(
    page: Page,
  ): Promise<{ readonly count: () => number; fail(): void; serve(): void }> {
    let count = 0;
    let isFailing = false;
    await page.context().route("**/*.wasm", (route) => {
      count += 1;
      return isFailing ? route.fulfill({ status: 503, body: "unavailable" }) : route.continue();
    });
    return {
      count: () => count,
      fail: () => {
        isFailing = true;
      },
      serve: () => {
        isFailing = false;
      },
    };
  }

  const inMemory = (texts: readonly string[]): Put => ({ medium: "memory", texts });

  it("is loaded once for the backends a worker opens at the same time", async () => {
    const page = await openPage();
    const requests = await countWasmRequestsOf(page);
    expect(await putAndReadHeldTexts(page, inMemory(["one"]), { medium, texts: ["two"] })).toEqual([["one"], ["two"]]);
    expect(requests.count()).toBe(1);
  });

  it("is loaded for the backend opened after one it failed to load for", async () => {
    const page = await openPage();
    const requests = await countWasmRequestsOf(page);
    requests.fail();
    await expect(putAndReadHeldTexts(page, inMemory([]))).rejects.toThrow();
    requests.serve();
    expect(await putAndReadHeldTexts(page, inMemory(["one"]))).toEqual([["one"]]);
  });
});
