import { join } from "node:path";
import {
  Worker as Thread,
  MessageChannel as ThreadMessageChannel,
  type MessagePort as ThreadPort,
} from "node:worker_threads";
import { Client, Growth, receiveBundleFile } from "@estoc/app";
import { portChannel } from "@estoc/channel";
import { writeTextMessage } from "@estoc/chat";
import { chatMessagesList, writtenCardsList } from "@estoc/chat/app";
import { recordCard } from "@estoc/correspondence";
import { send } from "@estoc/mailbox";
import { render } from "@solidjs/web";
import { afterEach, assert, describe, expect, it, onTestFinished } from "vitest";
import { cardFragmentOf } from "../src/card-link.ts";
import { ChatView } from "../src/chat-view.tsx";
import { makeCardAtService } from "../src/start.ts";
import { type RunningService, startMailboxService } from "./service.ts";

async function startService(): Promise<RunningService> {
  const service = await startMailboxService();
  onTestFinished(() => service.stop());
  return service;
}

interface Page {
  readonly client: Client;
  readonly growth: Growth;
}

// why: a port of a thread of Node takes and gives messages as one of a page does, under a type of its own.
const threadChannel = (port: ThreadPort) => portChannel(port as unknown as MessagePort);

// why: the runtime is in a thread of its own, as that of a page is in a worker: the `fetch` and the
// `WebSocket` that the actions and the trigger reach the service by are then those of Node and not of the DOM
// that this file runs with.
function pageOfChat(): Page {
  const calls = new ThreadMessageChannel();
  const growth = new ThreadMessageChannel();
  const thread = new Thread(join(import.meta.dirname, "runtime-thread.ts"), {
    workerData: { calls: calls.port2, growth: growth.port2 },
    transferList: [calls.port2, growth.port2],
  });
  onTestFinished(async () => {
    await thread.terminate();
    calls.port1.close();
    growth.port1.close();
  });
  return { client: new Client(threadChannel(calls.port1)), growth: new Growth(threadChannel(growth.port1)) };
}

function show({ client, growth }: Page, serviceOrigin: string): HTMLElement {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <ChatView source={client} growth={growth} serviceOrigin={serviceOrigin} />, root);
  onTestFinished(() => {
    dispose();
    root.remove();
  });
  return root;
}

const buttonNamed = (root: HTMLElement, name: string) =>
  Array.from(root.querySelectorAll("button")).find((button) => button.textContent === name);
const alertsOf = (root: HTMLElement) => Array.from(root.querySelectorAll("[role=alert]"), (alert) => alert.textContent);
const namesIn = (root: HTMLElement, label: string) =>
  Array.from(root.querySelectorAll(`nav[aria-label='${label}'] button`), (button) => button.textContent);
const messagesOf = (root: HTMLElement) =>
  Array.from(root.querySelectorAll(".message"), (message) => [
    message.classList.contains("mine") ? "mine" : "theirs",
    message.querySelector(".text")?.textContent,
  ]);
const cardLinkOf = (root: HTMLElement) =>
  root.querySelector<HTMLInputElement>("[aria-label='Link of your card']")?.value;
const messageFieldOf = (root: HTMLElement) => root.querySelector<HTMLTextAreaElement>("[aria-label='Message']");

async function start(root: HTMLElement, name: string): Promise<void> {
  await expect.poll(() => buttonNamed(root, "Start")).toBeDefined();
  const field = root.querySelector("input");
  assert.exists(field);
  field.value = name;
  buttonNamed(root, "Start")?.click();
}

async function showStarted(page: Page, serviceOrigin: string, name: string): Promise<HTMLElement> {
  await makeCardAtService(page.client, serviceOrigin, name);
  const root = show(page, serviceOrigin);
  await expect.poll(() => root.querySelector("h1")?.textContent).toBe(name);
  return root;
}

async function writtenCardAt({ client }: Page) {
  const [writtenCard] = (await client.rowsOf(writtenCardsList, 0)).rows;
  assert.exists(writtenCard);
  return { ...writtenCard.data, file: await client.bundleFileOf(writtenCard.data.card.link) };
}

async function recordCardOf(other: Page, { client }: Page) {
  const { file } = await writtenCardAt(other);
  const { root } = (await client.perform(receiveBundleFile, { file })).result.data;
  await client.perform(recordCard, { card: root });
  return root;
}

async function sayText(page: Page, to: Page, text: string): Promise<void> {
  const { signedIdentity } = await writtenCardAt(page);
  const card = await recordCardOf(to, page);
  const request = { actor: signedIdentity, card, text };
  const { message, mailbox } = (await page.client.perform(writeTextMessage, request)).result.data;
  await page.client.perform(send, { root: message, mailbox });
}

const textsAt = async ({ client }: Page) =>
  (await client.rowsOf(chatMessagesList, 0)).rows.map(({ data }) => data.text);

async function say(root: HTMLElement, text: string): Promise<void> {
  await expect.poll(() => messageFieldOf(root)).not.toBeNull();
  const field = messageFieldOf(root);
  assert.exists(field);
  field.value = text;
  buttonNamed(root, "Send")?.click();
}

afterEach(() => {
  location.hash = "";
});

describe("the page of a chat whose store has written no card", () => {
  it("asks for a name, and shows the name and a link of the card that it makes at the service once it starts", async () => {
    const { origin } = await startService();
    const page = pageOfChat();
    const root = show(page, origin);
    await start(root, "Alice");
    await expect.poll(() => root.querySelector("h1")?.textContent).toBe("Alice");
    const { file } = await writtenCardAt(page);
    expect(cardLinkOf(root)).toBe(`${location.origin}${location.pathname}${cardFragmentOf(file)}`);
    expect(buttonNamed(root, "Start")).toBeUndefined();
  });

  it("says that the service was not reached and asks for the name again, with no card written", async () => {
    const { origin, stop } = await startService();
    await stop();
    const page = pageOfChat();
    const root = show(page, origin);
    await start(root, "Alice");
    await expect.poll(() => alertsOf(root)).toHaveLength(1);
    expect(buttonNamed(root, "Start")).toBeDefined();
    expect((await page.client.rowsOf(writtenCardsList, 0)).rows).toEqual([]);
  });
});

describe("the page of a chat that is opened at the link of a card", () => {
  it("lists the card among the contacts once it is asked to add it, shows the conversation with that contact and takes the card out of the address", async () => {
    const { origin } = await startService();
    const [alice, bob] = [pageOfChat(), pageOfChat()];
    await makeCardAtService(bob.client, origin, "Bob");
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    const root = await showStarted(alice, origin, "Alice");
    expect(namesIn(root, "Contacts")).toEqual([]);

    buttonNamed(root, "Add to contacts")?.click();
    await expect.poll(() => namesIn(root, "Contacts")).toEqual(["Bob"]);
    expect(root.querySelector(".conversation h2")?.textContent).toBe("Bob");
    expect(buttonNamed(root, "Add to contacts")).toBeUndefined();
    expect(location.hash).toBe("");
  });

  it("takes the card out of the address and adds no contact once the card is declined", async () => {
    const { origin } = await startService();
    const [alice, bob] = [pageOfChat(), pageOfChat()];
    await makeCardAtService(bob.client, origin, "Bob");
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    const root = await showStarted(alice, origin, "Alice");

    buttonNamed(root, "Not now")?.click();
    await expect.poll(() => buttonNamed(root, "Add to contacts")).toBeUndefined();
    expect(location.hash).toBe("");
    expect(namesIn(root, "Contacts")).toEqual([]);
  });

  it("says why a fragment that holds no card is not added, and keeps asking", async () => {
    const { origin } = await startService();
    location.hash = "#bm90IGEgY2FyZA";
    const root = await showStarted(pageOfChat(), origin, "Alice");

    buttonNamed(root, "Add to contacts")?.click();
    await expect.poll(() => alertsOf(root)).toHaveLength(1);
    expect(buttonNamed(root, "Add to contacts")).toBeDefined();
  });

  it("asks to add a card that the address comes to hold while the page is shown", async () => {
    const { origin } = await startService();
    const [alice, bob] = [pageOfChat(), pageOfChat()];
    await makeCardAtService(bob.client, origin, "Bob");
    const root = await showStarted(alice, origin, "Alice");
    expect(buttonNamed(root, "Add to contacts")).toBeUndefined();

    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    await expect.poll(() => buttonNamed(root, "Add to contacts")).toBeDefined();
  });
});

describe("the page of a chat with a contact", () => {
  it("shows a text as its own once it is written, empties the field, and the mailbox of the contact takes the text", async () => {
    const { origin } = await startService();
    const [alice, bob] = [pageOfChat(), pageOfChat()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await recordCardOf(bob, alice);
    const root = show(alice, origin);

    await say(root, "hi Bob");
    await expect.poll(() => messagesOf(root)).toEqual([["mine", "hi Bob"]]);
    expect(messageFieldOf(root)?.value).toBe("");
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("shows a text that the contact sent once the store receives it, with nothing done on the page", async () => {
    const { origin } = await startService();
    const [alice, bob] = [pageOfChat(), pageOfChat()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await recordCardOf(bob, alice);
    const root = show(alice, origin);
    await expect.poll(() => namesIn(root, "Contacts")).toEqual(["Bob"]);

    await sayText(bob, alice, "hi Alice");
    await expect.poll(() => messagesOf(root)).toEqual([["theirs", "hi Alice"]]);
  });

  it("shows a text that is written and says that it was not sent when the mailbox of the contact is not reached", async () => {
    const { origin, stop } = await startService();
    const [alice, bob] = [pageOfChat(), pageOfChat()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await recordCardOf(bob, alice);
    const root = show(alice, origin);
    await expect.poll(() => namesIn(root, "Contacts")).toEqual(["Bob"]);
    await stop();

    await say(root, "hi Bob");
    await expect.poll(() => alertsOf(root)).toEqual([expect.stringContaining("is written and was not sent")]);
    expect(messagesOf(root)).toEqual([["mine", "hi Bob"]]);
  });
});

describe("the page of a chat that one of no contact wrote to", () => {
  it("lists the one who wrote under Others, and shows there what they wrote with no field to write back", async () => {
    const { origin } = await startService();
    const [alice, bob] = [pageOfChat(), pageOfChat()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    const root = show(alice, origin);
    await sayText(bob, alice, "hi Alice");

    const { identifier } = await writtenCardAt(bob);
    const shortName = `${identifier.link.slice(0, 15)}…`;
    await expect.poll(() => namesIn(root, "Others")).toEqual([shortName]);
    expect(namesIn(root, "Contacts")).toEqual([]);
    expect(messagesOf(root)).toEqual([]);

    buttonNamed(root, shortName)?.click();
    await expect.poll(() => messagesOf(root)).toEqual([["theirs", "hi Alice"]]);
    expect(messageFieldOf(root)).toBeNull();
  });
});
