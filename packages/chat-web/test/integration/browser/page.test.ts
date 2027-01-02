import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, Runtime } from "@estoc/app";
import { fetchMailboxOffer, openInbox } from "@estoc/carrier";
import { portChannel } from "@estoc/channel";
import { chatApp, signedObjectsList, writtenCardsList } from "@estoc/chat/app";
import { cardSchema } from "@estoc/correspondence";
import { signObjectSchema } from "@estoc/keyring";
import { mailboxSchema } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { DataObject, encodeObject, type Link } from "@estoc/object";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { type Browser, chromium, type Page } from "playwright";
import { build, preview } from "vite";
import { assert, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { cardFragmentOf } from "../../../src/card-link.ts";
import { makeCardAtCarrier } from "../../../src/start.ts";
import { startCarrier } from "../carrier.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));

let carrierOrigin: string;
let builtPages: string;
let browser: Browser;

beforeAll(async () => {
  const carrier = await startCarrier();
  carrierOrigin = carrier.origin;
  builtPages = await mkdtemp(join(tmpdir(), "chat-web-"));
  await build({
    root,
    logLevel: "error",
    define: { CARRIER_ORIGIN: JSON.stringify(carrier.origin) },
    build: { outDir: builtPages },
  });
  browser = await chromium.launch();
  return async () => {
    await browser.close();
    await rm(builtPages, { recursive: true });
    await carrier.stop();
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
      fields.map((field) =>
        field instanceof HTMLInputElement
          ? { value: field.value, isDisabled: field.matches(":disabled") }
          : { tagName: field.tagName },
      ),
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
const otherNamesIn = (page: Page) =>
  page.getByRole("navigation", { name: "Others" }).locator(".name").allTextContents();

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
  it("show each the texts that the two wrote to each other once one has added the card of the other, and show them again once loaded again", async () => {
    const origin = await servePages();
    const [alice, bob] = [await openPage(origin), await openPage(origin)];
    const [aliceLink, bobLink] = [await start(alice, "Alice"), await start(bob, "Bob")];

    await addContactAt(bobLink, alice);
    await expect.poll(() => contactNamesIn(alice)).toEqual(["Bob"]);
    await say(alice, "hi Bob");
    await expect.poll(() => messagesOf(alice)).toEqual([["mine", "hi Bob"]]);

    await expect.poll(() => otherNamesIn(bob)).toEqual(["Alice"]);
    expect(await contactNamesIn(bob)).toEqual([]);
    await bob.getByRole("navigation", { name: "Others" }).getByText("Alice").click();
    await expect.poll(() => messagesOf(bob)).toEqual([["theirs", "hi Bob"]]);
    await say(bob, "hi Alice");
    await expect.poll(() => contactNamesIn(bob)).toEqual(["Alice"]);
    await expect.poll(() => bob.getByRole("navigation", { name: "Others" }).count()).toBe(0);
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
    await alice.getByRole("navigation", { name: "Contacts" }).getByText("Bob").click();
    await expect
      .poll(() => messagesOf(alice))
      .toEqual([
        ["mine", "hi Bob"],
        ["theirs", "hi Alice"],
      ]);
  });
});

/**
 * why: the cards are made in this process and not by a page, as a page makes one card of its identity,
 * and these are two of one identity that name a mailbox each.
 */
async function cardsOfOneIdentity(pagesOrigin: string, names: readonly [earlier: string, later: string]) {
  const queryable = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
  const { port1, port2 } = new MessageChannel();
  const service = (await Runtime.open(queryable, chatApp)).serve(portChannel(port1));
  const channel = portChannel(port2);
  onTestFinished(async () => {
    channel.close();
    await service;
  });
  const client = new Client(channel);
  await makeCardAtCarrier(client, carrierOrigin, names[0]);
  const [earlier] = (await (await client.snapshot()).pageOf(writtenCardsList, 0)).rows;
  assert.exists(earlier);
  const identity = await earlier.readLinkedBlob(earlier.data.identity.link);
  const fetchedOffer = (await client.perform(fetchMailboxOffer, { origin: carrierOrigin })).result;
  const offer = await fetchedOffer.readLinkedBlob(fetchedOffer.data.mailboxOffer.link);
  const openedInbox = (await client.perform(openInbox, { offer })).result;
  const mailbox = await openedInbox.readLinkedBlob(openedInbox.data.mailbox.link);
  const laterCard = encodeObject(cardSchema, { name: names[1], mailbox, at: Date.now() });
  const request = encodeObject(signObjectSchema, { identity, object: laterCard });
  await client.writeRoot(request);
  const later = (await (await client.snapshot()).pageOf(signedObjectsList, 0)).rows.find(
    ({ data }) => data.request.link === request.link,
  );
  assert.exists(later);
  const cardAt = async (card: Link<unknown>, mailbox: Link<DataObject<typeof mailboxSchema>>) => {
    const { transport } = new DataObject(await (await queryable.store.readHead()).readObject(mailbox), mailboxSchema)
      .data;
    return {
      link: pagesOrigin + cardFragmentOf(await client.bundleFileOf(await client.readObject(card))),
      mailboxAddress: new DataObject(
        await (await queryable.store.readHead()).readObject(transport.link),
        httpTransport.schema,
      ).data.url,
    };
  };
  return [
    await cardAt(earlier.data.card.link, earlier.data.mailbox.link),
    await cardAt(later.data.signature.link, mailbox.link),
  ] as const;
}

describe("the page of a chat that added two cards of one identity, each of a mailbox of its own", () => {
  it("lists the identity once by the name on the later card, sends a text to the mailbox of the later card each time it is asked to, before and after it is loaded again, and shows the text once", async () => {
    const origin = await servePages();
    const [home, work] = await cardsOfOneIdentity(origin, ["Bob at home", "Bob at work"]);
    const alice = await openPage(origin);
    await start(alice, "Alice");
    const posts: string[] = [];
    let postsToTurnBack = 0;
    await alice.context().route(`${carrierOrigin}/**`, (route) => {
      const request = route.request();
      if (request.method() !== "POST" || ![home.mailboxAddress, work.mailboxAddress].includes(request.url()))
        return route.continue();
      posts.push(request.url());
      if (postsToTurnBack === 0) return route.continue();
      postsToTurnBack -= 1;
      return route.abort("connectionrefused");
    });
    await addContactAt(home.link, alice);
    await expect.poll(() => contactNamesIn(alice)).toEqual(["Bob at home"]);
    await expect.poll(() => posts).toEqual([home.mailboxAddress]);
    await addContactAt(work.link, alice);
    await expect.poll(() => contactNamesIn(alice)).toEqual(["Bob at work"]);
    await expect.poll(() => posts).toEqual([home.mailboxAddress, work.mailboxAddress]);
    const sendOfTextAt = async () => ({
      postCount: posts.length,
      alertCount: await alice.locator(".message [role=alert]").count(),
      noteCount: await alice.locator(".message .note").count(),
      sendsOffered: await alice.locator(".message button").allTextContents(),
    });

    postsToTurnBack = 2;
    await say(alice, "hi Bob");
    const turnedBack = { alertCount: 1, noteCount: 0, sendsOffered: ["Send it"] };
    const sendOfText = alice.locator(".message", { hasText: "hi Bob" }).getByRole("button", { name: "Send it" });
    await expect.poll(sendOfTextAt).toEqual({ postCount: 3, ...turnedBack });
    await sendOfText.click();
    await expect.poll(sendOfTextAt).toEqual({ postCount: 4, ...turnedBack });

    await alice.reload();
    await alice.getByRole("navigation", { name: "Contacts" }).getByText("Bob at work").click();
    await expect.poll(sendOfTextAt).toEqual({ postCount: 4, ...turnedBack });
    await sendOfText.click();
    await expect.poll(sendOfTextAt).toEqual({ postCount: 5, alertCount: 0, noteCount: 0, sendsOffered: [] });
    expect(posts.slice(2)).toEqual([work.mailboxAddress, work.mailboxAddress, work.mailboxAddress]);
    expect(await messagesOf(alice)).toEqual([["mine", "hi Bob"]]);
  });
});

describe("the page of a chat in a window of 600 by 360", () => {
  it("scrolls each text, the field of the message and its Send button to where a click reaches them", async () => {
    const origin = await servePages();
    const [alice, bob] = [await openPage(origin), await openPage(origin)];
    await start(alice, "Alice");
    await addContactAt(await start(bob, "Bob"), alice);
    await expect.poll(() => contactNamesIn(alice)).toEqual(["Bob"]);
    await say(alice, "hi Bob");
    await say(alice, "are you there");
    await expect.poll(() => messagesOf(alice)).toHaveLength(2);

    await alice.setViewportSize({ width: 600, height: 360 });
    const parts = [
      ...(await alice.locator(".message .text").all()),
      alice.getByRole("textbox", { name: "Message" }),
      alice.getByRole("button", { name: "Send", exact: true }),
    ];
    const arePartsReached: boolean[] = [];
    for (const part of parts) {
      await part.scrollIntoViewIfNeeded();
      arePartsReached.push(
        await part.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        }),
      );
    }
    expect(arePartsReached).toEqual([true, true, true, true]);
  });
});
