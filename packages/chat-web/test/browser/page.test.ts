import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { startMailboxService } from "../service.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

let builtPages: string;
let browser: Browser;

beforeAll(async () => {
  const service = await startMailboxService();
  builtPages = await mkdtemp(join(tmpdir(), "chat-web-"));
  await build({
    root,
    logLevel: "error",
    define: { MAILBOX_SERVICE_ORIGIN: JSON.stringify(service.origin) },
    build: { outDir: builtPages },
  });
  browser = await chromium.launch();
  return async () => {
    await browser.close();
    await rm(builtPages, { recursive: true });
    await service.stop();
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

/** why: a context of its own, so the page has a store of its own, as that of another browser. */
async function openPage(address: string): Promise<Page> {
  const context = await browser.newContext();
  onTestFinished(() => context.close());
  const page = await context.newPage();
  await page.goto(address);
  return page;
}

// why: the alerts and the field of the name are read with the heading, so a start that does not come about
// says what the page said, what it was asked to start with and whether it is starting.
const startOf = async (page: Page) => ({
  heading: await page.getByRole("heading", { level: 1 }).allTextContents(),
  alerts: await page.getByRole("alert").allTextContents(),
  nameFields: await page
    .getByRole("textbox", { name: "Your name" })
    .evaluateAll((fields) =>
      fields.map((field) => ({ value: (field as HTMLInputElement).value, isDisabled: field.matches(":disabled") })),
    ),
});

async function start(page: Page, name: string): Promise<string> {
  await page.getByRole("textbox", { name: "Your name" }).fill(name);
  await page.getByRole("button", { name: "Start" }).click();
  await expect.poll(() => startOf(page)).toEqual({ heading: [name], alerts: [], nameFields: [] });
  return page.getByRole("textbox", { name: "Link of your card" }).inputValue();
}

const contactNamesIn = (page: Page) =>
  page.getByRole("navigation", { name: "Contacts" }).locator(".name").allTextContents();
const strangersIn = (page: Page) =>
  page.getByRole("navigation", { name: "Others" }).getByRole("button").allTextContents();

const messagesOf = (page: Page) =>
  page
    .locator(".message")
    .evaluateAll((messages) =>
      messages.map((message) => [
        message.classList.contains("mine") ? "mine" : "theirs",
        message.querySelector(".text")?.textContent,
      ]),
    );

async function addContactAt(link: string, page: Page): Promise<void> {
  await page.goto(link);
  await page.getByRole("button", { name: "Add to contacts" }).click();
}

async function say(page: Page, text: string): Promise<void> {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("textbox", { name: "Message" }).press("Enter");
}

describe("the pages of a chat that two browsers keep", () => {
  it("show each the texts that the two wrote to each other once each has added the card of the other, and show them again once loaded again", async () => {
    const origin = await servePages();
    const [alice, bob] = [await openPage(origin), await openPage(origin)];
    const [aliceLink, bobLink] = [await start(alice, "Alice"), await start(bob, "Bob")];

    await addContactAt(bobLink, alice);
    await expect.poll(() => contactNamesIn(alice)).toEqual(["Bob"]);
    await say(alice, "hi Bob");
    await expect.poll(() => messagesOf(alice)).toEqual([["mine", "hi Bob"]]);

    await expect.poll(() => strangersIn(bob)).toHaveLength(1);
    await addContactAt(aliceLink, bob);
    await expect.poll(() => contactNamesIn(bob)).toEqual(["Alice"]);
    await expect.poll(() => bob.getByRole("navigation", { name: "Others" }).count()).toBe(0);
    await expect.poll(() => messagesOf(bob)).toEqual([["theirs", "hi Bob"]]);
    await say(bob, "hi Alice");
    const texts = [
      ["hi Bob", "hi Alice"],
      ["hi Bob", "hi Alice"],
    ];
    await expect
      .poll(async () => [await messagesOf(alice), await messagesOf(bob)].map((shown) => shown.map(([, text]) => text)))
      .toEqual(texts);
    expect(await messagesOf(alice)).toEqual([
      ["mine", "hi Bob"],
      ["theirs", "hi Alice"],
    ]);

    await alice.reload();
    await expect.poll(() => alice.getByRole("heading", { level: 1 }).allTextContents()).toEqual(["Alice"]);
    expect(await alice.getByRole("textbox", { name: "Link of your card" }).inputValue()).toBe(aliceLink);
    await expect
      .poll(() => messagesOf(alice))
      .toEqual([
        ["mine", "hi Bob"],
        ["theirs", "hi Alice"],
      ]);
  });
});
