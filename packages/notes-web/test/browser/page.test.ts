import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));

let builtPages: string;
let browser: Browser;

beforeAll(async () => {
  builtPages = await mkdtemp(join(tmpdir(), "notes-web-"));
  await build({ root, logLevel: "error", build: { outDir: builtPages } });
  browser = await chromium.launch();
  return async () => {
    await browser.close();
    await rm(builtPages, { recursive: true });
  };
});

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

/** why: a context of its own, so the page starts with nothing kept of any origin. */
async function openPage(address: string): Promise<Page> {
  const context = await browser.newContext();
  onTestFinished(() => context.close());
  const page = await context.newPage();
  await page.goto(address);
  return page;
}

const textsOf = (page: Page) => page.locator(".notes .text").allTextContents();

async function writeNote(page: Page, text: string): Promise<void> {
  await page.getByRole("textbox", { name: "New note" }).fill(text);
  await page.getByRole("button", { name: "Write" }).click();
  await page.locator(".notes .text").getByText(text, { exact: true }).waitFor();
}

describe("the page of the notes that a browser keeps", () => {
  it("shows the notes it had written and revised once it is loaded again", async () => {
    const page = await openPage(await servePages());
    await page.getByRole("textbox", { name: "New note" }).fill("milk");
    await page.getByRole("button", { name: "Write" }).click();
    await expect.poll(() => textsOf(page)).toEqual(["milk"]);
    await page.getByRole("textbox", { name: "New note" }).fill("call Bob");
    await page.getByRole("button", { name: "Write" }).click();
    await expect.poll(() => textsOf(page)).toEqual(["call Bob", "milk"]);

    await page.getByRole("listitem").filter({ hasText: "milk" }).getByRole("button", { name: "Revise" }).click();
    await page.getByRole("textbox", { name: "Text of the note" }).fill("milk, bread");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => textsOf(page)).toEqual(["milk, bread", "call Bob"]);

    await page.reload();
    await expect.poll(() => textsOf(page)).toEqual(["milk, bread", "call Bob"]);
  });

  it("says on a second page that the files are open elsewhere, and shows the notes there once the first is closed and it is loaded again", async () => {
    const origin = await servePages();
    const context = await browser.newContext();
    onTestFinished(() => context.close());
    const first = await context.newPage();
    await first.goto(origin);
    await first.getByRole("textbox", { name: "New note" }).fill("milk");
    await first.getByRole("button", { name: "Write" }).click();
    await expect.poll(() => textsOf(first)).toEqual(["milk"]);

    const second = await context.newPage();
    await second.goto(origin);
    await expect
      .poll(() => second.getByRole("alert").allTextContents())
      .toEqual([expect.stringContaining("are open elsewhere")]);

    await first.close();
    await second.reload();
    await expect.poll(() => textsOf(second)).toEqual(["milk"]);
  });

  it("shows no notes once its store is cleared, which waits for a second page that has the files open to be closed", async () => {
    const origin = await servePages();
    const context = await browser.newContext();
    onTestFinished(() => context.close());
    const holder = await context.newPage();
    await holder.goto(origin);
    await writeNote(holder, "milk");

    const page = await context.newPage();
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto(origin);
    await expect.poll(() => page.getByRole("alert").count()).toBe(1);
    await page.getByRole("button", { name: "Clear the store" }).click();
    await expect.poll(() => page.getByRole("status").count()).toBe(1);
    await writeNote(holder, "bread");

    await holder.close();
    await page.getByText("The store has no notes.").waitFor();
    await writeNote(page, "call Bob");
    await page.getByRole("button", { name: "Clear the store" }).click();
    await page.getByText("The store has no notes.").waitFor();
  });

  it("keeps its notes where clearing the store is not confirmed", async () => {
    const page = await openPage(await servePages());
    page.on("dialog", (dialog) => dialog.dismiss());
    await writeNote(page, "milk");
    await page.getByRole("button", { name: "Clear the store" }).click();
    await writeNote(page, "bread");
    expect(await textsOf(page)).toEqual(["bread", "milk"]);
  });
});
