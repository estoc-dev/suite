import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Locator, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const runtimeMain = fileURLToPath(new URL("../../../explorer/src/main.ts", import.meta.url));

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

describe("the page of a store that a runtime of the machine holds", () => {
  it("shows the lists of the runtime, and says that the channel is closed once the runtime stops", async () => {
    const folder = await mkdtemp(join(tmpdir(), "explorer-web-"));
    const runtime = spawn(process.execPath, [runtimeMain, join(folder, "store.db"), builtPages, "0"], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    onTestFinished(async () => {
      if (runtime.exitCode === null) await Promise.all([once(runtime, "exit"), runtime.kill()]);
      await rm(folder, { recursive: true });
    });
    const [line]: string[] = await once(runtime.stdout.setEncoding("utf8"), "data");
    assert.exists(line);
    const [address] = line.match(/http:\S+/) ?? [];
    assert.exists(address);
    const page = await openPage(address);
    await expect.poll(() => page.getByRole("link", { name: "Held Keys", exact: true }).count()).toBe(1);

    await Promise.all([once(runtime, "exit"), runtime.kill()]);
    await expect
      .poll(() => alertsOf(page))
      .toContainEqual(expect.stringContaining("The channel to the runtime is closed"));
  });
});
