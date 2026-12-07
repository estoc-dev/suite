import { join } from "node:path";
import {
  Worker as Thread,
  MessageChannel as ThreadMessageChannel,
  type MessagePort as ThreadPort,
} from "node:worker_threads";
import { Client, Growth, receiveBundleFile } from "@estoc/app";
import { portChannel } from "@estoc/channel";
import { writeTextMessage } from "@estoc/chat";
import { chatMessagesList, givenCardsList, writtenCardsList } from "@estoc/chat/app";
import { recordCard, sendMessage, writeMessage } from "@estoc/correspondence";
import { fetchService } from "@estoc/mailbox-service";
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
function startChatPage(): Page {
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

type Source = Pick<Client, "rowsOf" | "perform" | "bundleFileOf">;

function show({ client, growth }: Page, serviceOrigin: string, source: Source = client): HTMLElement {
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <ChatView source={source} growth={growth} serviceOrigin={serviceOrigin} />, root);
  onTestFinished(() => {
    dispose();
    root.remove();
  });
  return root;
}

const buttonNamed = (root: HTMLElement, name: string) =>
  Array.from(root.querySelectorAll("button")).find((button) => button.textContent === name);
const alertsOf = (root: HTMLElement) =>
  Array.from(root.querySelectorAll("[role=alert]"))
    .filter((alert) => alert.closest("[hidden]") === null)
    .map((alert) => alert.textContent);
const textsOf = (root: HTMLElement, selector: string) =>
  Array.from(root.querySelectorAll(selector), (element) => element.textContent);
const contactNamesIn = (root: HTMLElement) => textsOf(root, "nav[aria-label='Contacts'] .name");
const contactIdentifiersIn = (root: HTMLElement) => textsOf(root, "nav[aria-label='Contacts'] .muted");
const othersIn = (root: HTMLElement) =>
  Array.from(
    root.querySelectorAll("nav[aria-label='Others'] button"),
    (button) => (button.querySelector(".name") ?? button).textContent,
  );
const contactButtonsIn = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLButtonElement>("nav[aria-label='Contacts'] button"));
const contactNamed = (root: HTMLElement, name: string) =>
  contactButtonsIn(root).find((button) => button.querySelector(".name")?.textContent === name);
const otherNamed = (root: HTMLElement, name: string) =>
  Array.from(root.querySelectorAll<HTMLButtonElement>("nav[aria-label='Others'] button")).find(
    (button) => button.querySelector(".name")?.textContent === name,
  );
const conversationHeadOf = (root: HTMLElement) => textsOf(root, ".conversation header > *");
const messagesOf = (root: HTMLElement) =>
  Array.from(root.querySelectorAll(".message"), (message) => [
    message.classList.contains("mine") ? "mine" : "theirs",
    message.querySelector(".text")?.textContent,
  ]);
const shortNameOf = (identifier: string) => `${identifier.slice(0, 15)}…`;
const cardLinkOf = (root: HTMLElement) =>
  root.querySelector<HTMLInputElement>("[aria-label='Link of your card']")?.value;
const messageFieldOf = (root: HTMLElement) =>
  root.querySelector<HTMLTextAreaElement>("form:not([hidden]) [aria-label='Message']");
const sendOfShownFormIn = (root: HTMLElement) =>
  messageFieldOf(root)?.closest("form")?.querySelector<HTMLButtonElement>("button[type=submit]");
const sendNotesIn = (root: HTMLElement) => textsOf(root, ".message .note");
const sendsOfferedIn = (root: HTMLElement) => textsOf(root, ".message button");
const cardSendNotesIn = (root: HTMLElement) => textsOf(root, ".given-cards .note");
const cardSendsOfferedIn = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLButtonElement>(".given-cards button"));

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

async function writeOwnCard(page: Page, to: Page) {
  const { signedIdentity, card } = await writtenCardAt(page);
  const request = { actor: signedIdentity, to: (await writtenCardAt(to)).identifier, body: card };
  return (await page.client.perform(writeMessage, request)).result.data.message;
}

async function addContact(other: Page, page: Page): Promise<void> {
  await recordCardOf(other, page);
  await page.client.perform(sendMessage, { message: await writeOwnCard(page, other) });
}

const namesOfCardsGivenTo = async ({ client }: Page) =>
  (await client.rowsOf(givenCardsList, 0)).rows.map(({ data }) => data.name).sort();

async function sayText(page: Page, to: Page, text: string): Promise<void> {
  const { signedIdentity } = await writtenCardAt(page);
  await recordCardOf(to, page);
  const request = { actor: signedIdentity, to: (await writtenCardAt(to)).identifier, text };
  const { message } = (await page.client.perform(writeTextMessage, request)).result.data;
  await page.client.perform(sendMessage, { message });
}

const textsAt = async ({ client }: Page) =>
  (await client.rowsOf(chatMessagesList, 0)).rows.map(({ data }) => data.text);

async function say(root: HTMLElement, text: string): Promise<void> {
  await expect.poll(() => messageFieldOf(root)).not.toBeNull();
  const field = messageFieldOf(root);
  assert.exists(field);
  field.value = text;
  sendOfShownFormIn(root)?.click();
}

afterEach(() => {
  location.hash = "";
});

describe("the page of a chat whose store has written no card", () => {
  it("asks for a name, and shows the name and a link of the card that it makes at the service once it starts", async () => {
    const { origin } = await startService();
    const page = startChatPage();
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
    const page = startChatPage();
    const root = show(page, origin);
    await start(root, "Alice");
    await expect.poll(() => alertsOf(root)).toHaveLength(1);
    expect(buttonNamed(root, "Start")).toBeDefined();
    expect((await page.client.rowsOf(writtenCardsList, 0)).rows).toEqual([]);
  });
});

describe("the page of a chat that is opened at the link of a card", () => {
  it("lists the one the card is of among the contacts once it is asked to add it, gives them its own card, shows the conversation with them and takes the card out of the address", async () => {
    const { origin } = await startService();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    const root = await showStarted(alice, origin, "Alice");
    expect(contactNamesIn(root)).toEqual([]);

    buttonNamed(root, "Add to contacts")?.click();
    await expect.poll(() => contactNamesIn(root)).toEqual(["Bob"]);
    expect(root.querySelector(".conversation h2")?.textContent).toBe("Bob");
    expect(buttonNamed(root, "Add to contacts")).toBeUndefined();
    expect(location.hash).toBe("");
    await expect.poll(() => namesOfCardsGivenTo(bob)).toEqual(["Alice"]);
    await expect.poll(() => cardSendNotesIn(root)).toEqual([]);
  });

  it("says that a link which holds a signature over what is no card adds no contact, keeps asking and keeps the conversation that is shown", async () => {
    const { origin } = await startService();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const { service } = (await alice.client.perform(fetchService, { origin })).result.data;
    const fragment = cardFragmentOf(await alice.client.bundleFileOf(service.link));
    location.hash = fragment;
    const root = show(alice, origin);
    await expect.poll(() => contactNamesIn(root)).toEqual(["Bob"]);

    buttonNamed(root, "Add to contacts")?.click();
    await expect.poll(() => alertsOf(root)).toHaveLength(1);
    expect(buttonNamed(root, "Add to contacts")).toBeDefined();
    expect(location.hash).toBe(fragment);
    expect(contactNamesIn(root)).toEqual(["Bob"]);
    expect(root.querySelector(".conversation h2")?.textContent).toBe("Bob");
  });

  it("adds the card that it was asked to add and keeps asking about the card that the address came to hold meanwhile", async () => {
    const { origin } = await startService();
    const [alice, bob, carol] = [startChatPage(), startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(carol.client, origin, "Carol");
    const carolFragment = cardFragmentOf((await writtenCardAt(carol)).file);
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    const root = await showStarted(alice, origin, "Alice");

    buttonNamed(root, "Add to contacts")?.click();
    location.hash = carolFragment;
    await expect.poll(() => contactNamesIn(root)).toEqual(["Bob"]);
    expect(location.hash).toBe(carolFragment);

    await expect.poll(() => buttonNamed(root, "Add to contacts")?.closest("fieldset")?.disabled).toBe(false);
    buttonNamed(root, "Add to contacts")?.click();
    await expect.poll(() => contactNamesIn(root).sort()).toEqual(["Bob", "Carol"]);
    expect(root.querySelector(".conversation h2")?.textContent).toBe("Carol");
    expect(location.hash).toBe("");
  });

  it("adds the card that it was asked to add and keeps the card that the address holds before the page is told of it", async () => {
    const { origin } = await startService();
    const [alice, bob, carol] = [startChatPage(), startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(carol.client, origin, "Carol");
    const carolFragment = cardFragmentOf((await writtenCardAt(carol)).file);
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    // why: the address of a page holds the next card before `hashchange` is dispatched. A listener that is
    // added before those of the page keeps the event from them here, and the page is told later.
    const heldHashChange = Promise.withResolvers<void>();
    const holdHashChange = (event: Event) => {
      if (location.hash !== carolFragment) return;
      event.stopImmediatePropagation();
      heldHashChange.resolve();
    };
    window.addEventListener("hashchange", holdHashChange);
    onTestFinished(() => window.removeEventListener("hashchange", holdHashChange));
    const root = await showStarted(alice, origin, "Alice");
    const askingOfBob = buttonNamed(root, "Add to contacts");

    askingOfBob?.click();
    location.hash = carolFragment;
    await heldHashChange.promise;
    await expect.poll(() => contactNamesIn(root)).toEqual(["Bob"]);
    await expect.poll(() => askingOfBob?.closest("fieldset")?.disabled).toBe(false);
    expect(buttonNamed(root, "Add to contacts")).toBe(askingOfBob);
    expect(location.hash).toBe(carolFragment);

    window.removeEventListener("hashchange", holdHashChange);
    window.dispatchEvent(new Event("hashchange"));
    await expect.poll(() => buttonNamed(root, "Add to contacts")).not.toBe(askingOfBob);
    buttonNamed(root, "Add to contacts")?.click();
    await expect.poll(() => contactNamesIn(root).sort()).toEqual(["Bob", "Carol"]);
    expect(root.querySelector(".conversation h2")?.textContent).toBe("Carol");
    expect(location.hash).toBe("");
  });

  it("takes the card out of the address and adds no contact once the card is declined", async () => {
    const { origin } = await startService();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    const root = await showStarted(alice, origin, "Alice");

    buttonNamed(root, "Not now")?.click();
    await expect.poll(() => buttonNamed(root, "Add to contacts")).toBeUndefined();
    expect(location.hash).toBe("");
    expect(contactNamesIn(root)).toEqual([]);
  });

  it("says why a fragment that holds no card is not added, and keeps asking", async () => {
    const { origin } = await startService();
    location.hash = "#bm90IGEgY2FyZA";
    const root = await showStarted(startChatPage(), origin, "Alice");

    buttonNamed(root, "Add to contacts")?.click();
    await expect.poll(() => alertsOf(root)).toHaveLength(1);
    expect(buttonNamed(root, "Add to contacts")).toBeDefined();
  });

  it("asks to add a card that the address comes to hold while the page is shown", async () => {
    const { origin } = await startService();
    const [alice, bob] = [startChatPage(), startChatPage()];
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
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const root = show(alice, origin);

    await say(root, "hi Bob");
    await expect.poll(() => messagesOf(root)).toEqual([["mine", "hi Bob"]]);
    expect(messageFieldOf(root)?.value).toBe("");
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => sendNotesIn(root)).toEqual([]);
    expect(sendsOfferedIn(root)).toEqual([]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("shows a text that the contact sent once the store receives it, with nothing done on the page", async () => {
    const { origin } = await startService();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const root = show(alice, origin);
    await expect.poll(() => contactNamesIn(root)).toEqual(["Bob"]);

    await sayText(bob, alice, "hi Alice");
    await expect.poll(() => messagesOf(root)).toEqual([["theirs", "hi Alice"]]);
    expect([sendNotesIn(root), sendsOfferedIn(root)]).toEqual([[], []]);
  });

  it("says of a text that was written and not sent that no send of it is recorded, and sends it to the contact once asked to", async () => {
    const { origin } = await startService();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const request = {
      actor: (await writtenCardAt(alice)).signedIdentity,
      to: (await writtenCardAt(bob)).identifier,
    };
    await alice.client.perform(writeTextMessage, { ...request, text: "hi Bob" });
    const root = show(alice, origin);

    await expect.poll(() => sendNotesIn(root)).toEqual(["No send of this message is recorded."]);
    expect(alertsOf(root)).toEqual([]);
    expect(await textsAt(bob)).toEqual([]);

    buttonNamed(root, "Send it")?.click();
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => [sendNotesIn(root), sendsOfferedIn(root)]).toEqual([[], []]);
  });

  it("says nothing more of a text once it is sent on request, though the lists are not read after it", async () => {
    const { origin } = await startService();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const request = {
      actor: (await writtenCardAt(alice)).signedIdentity,
      to: (await writtenCardAt(bob)).identifier,
    };
    await alice.client.perform(writeTextMessage, { ...request, text: "hi Bob" });
    let areListsRead = true;
    const rowsOf = ((...parameters: Parameters<Client["rowsOf"]>) =>
      areListsRead
        ? alice.client.rowsOf(...parameters)
        : Promise.reject(new Error("the list is not read"))) as Client["rowsOf"];
    const root = show(alice, origin, {
      rowsOf,
      perform: (action, request) => alice.client.perform(action, request),
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
    });
    await expect.poll(() => sendsOfferedIn(root)).toEqual(["Send it"]);
    areListsRead = false;

    buttonNamed(root, "Send it")?.click();
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => alertsOf(root)).toEqual(["the list is not read"]);
    expect(messagesOf(root)).toEqual([["mine", "hi Bob"]]);
    await expect.poll(() => [sendNotesIn(root), sendsOfferedIn(root)]).toEqual([[], []]);
  });

  it("shows a text that is written and says that the mailbox of the contact is not known to have taken it when that mailbox is not reached", async () => {
    const { origin, stop } = await startService();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const root = show(alice, origin);
    await expect.poll(() => contactNamesIn(root)).toEqual(["Bob"]);
    await stop();

    await say(root, "hi Bob");
    await expect.poll(() => alertsOf(root)).toEqual([expect.stringContaining("is not known")]);
    expect(messagesOf(root)).toEqual([["mine", "hi Bob"]]);
    expect(sendsOfferedIn(root)).toEqual(["Send it"]);
  });

  it("sends a text that is written though the lists are not read after it", async () => {
    const { origin } = await startService();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await addContact(bob, alice);
    let areListsRead = true;
    const rowsOf = ((...parameters: Parameters<Client["rowsOf"]>) =>
      areListsRead
        ? alice.client.rowsOf(...parameters)
        : Promise.reject(new Error("the list is not read"))) as Client["rowsOf"];
    const root = show(alice, origin, {
      rowsOf,
      perform: (action, request) => alice.client.perform(action, request),
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
    });
    await expect.poll(() => contactNamesIn(root)).toEqual(["Bob"]);
    areListsRead = false;

    await say(root, "hi Bob");
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
  });
});

describe("the page of a chat with two contacts", () => {
  async function showWithContacts(
    origin: string,
    names: readonly [string, string],
    sourceOver: (client: Client) => Source = (client) => client,
  ) {
    const [alice, first, second] = [startChatPage(), startChatPage(), startChatPage()];
    await makeCardAtService(first.client, origin, names[0]);
    await makeCardAtService(second.client, origin, names[1]);
    await makeCardAtService(alice.client, origin, "Alice");
    await addContact(first, alice);
    await addContact(second, alice);
    const root = show(alice, origin, sourceOver(alice.client));
    await expect.poll(() => contactNamesIn(root)).toHaveLength(2);
    return { root, first, second };
  }

  it("shows an empty field for one contact while what was typed for the other is kept for that other, and writes to the one picked", async () => {
    const { origin } = await startService();
    const { root, first: bob, second: carol } = await showWithContacts(origin, ["Bob", "Carol"]);
    contactNamed(root, "Bob")?.click();
    await expect.poll(() => conversationHeadOf(root)[0]).toBe("Bob");
    const field = messageFieldOf(root);
    assert.exists(field);
    field.value = "a draft for Bob";

    contactNamed(root, "Carol")?.click();
    await expect.poll(() => conversationHeadOf(root)[0]).toBe("Carol");
    expect(messageFieldOf(root)?.value).toBe("");
    await say(root, "hi Carol");
    await expect.poll(() => textsAt(carol)).toEqual(["hi Carol"]);
    expect(await textsAt(bob)).toEqual([]);

    contactNamed(root, "Bob")?.click();
    await expect.poll(() => conversationHeadOf(root)[0]).toBe("Bob");
    expect(messageFieldOf(root)?.value).toBe("a draft for Bob");
  });

  it("keeps a text whose writing fails while the other contact is shown and says why once the first is picked again, and writes the text once asked again", async () => {
    const { origin } = await startService();
    const heldWriting = Promise.withResolvers<never>();
    let isWritingHeld = true;
    const {
      root,
      first: bob,
      second: carol,
    } = await showWithContacts(origin, ["Bob", "Carol"], (client) => ({
      rowsOf: ((...parameters: Parameters<Client["rowsOf"]>) => client.rowsOf(...parameters)) as Client["rowsOf"],
      perform: ((action, request) =>
        action === writeTextMessage && isWritingHeld
          ? heldWriting.promise
          : client.perform(action, request)) as Client["perform"],
      bundleFileOf: (card) => client.bundleFileOf(card),
    }));
    contactNamed(root, "Bob")?.click();
    await expect.poll(() => conversationHeadOf(root)[0]).toBe("Bob");
    await say(root, "hi Bob");
    await expect.poll(() => messageFieldOf(root)?.closest("fieldset")?.disabled).toBe(true);

    contactNamed(root, "Carol")?.click();
    await expect.poll(() => conversationHeadOf(root)[0]).toBe("Carol");
    expect(messageFieldOf(root)?.value).toBe("");
    expect(messageFieldOf(root)?.closest("fieldset")?.disabled).toBe(false);
    isWritingHeld = false;
    heldWriting.reject(new Error("the store is not written"));
    await say(root, "hi Carol");
    await expect.poll(() => textsAt(carol)).toEqual(["hi Carol"]);
    expect(messageFieldOf(root)?.value).toBe("");
    expect(alertsOf(root)).toEqual([]);

    contactNamed(root, "Bob")?.click();
    await expect.poll(() => alertsOf(root)).toEqual(["the store is not written"]);
    expect(messageFieldOf(root)?.value).toBe("hi Bob");
    expect(messagesOf(root)).toEqual([]);

    sendOfShownFormIn(root)?.click();
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => [messageFieldOf(root)?.value, alertsOf(root)]).toEqual(["", []]);
  });

  it("says what came of a send that fails while the other contact is shown once the first is picked again, and sends the text once asked to", async () => {
    const { origin } = await startService();
    const heldSend = Promise.withResolvers<never>();
    let isSendHeld = true;
    const {
      root,
      first: bob,
      second: carol,
    } = await showWithContacts(origin, ["Bob", "Carol"], (client) => ({
      rowsOf: ((...parameters: Parameters<Client["rowsOf"]>) => client.rowsOf(...parameters)) as Client["rowsOf"],
      perform: ((action, request) =>
        action === sendMessage && isSendHeld ? heldSend.promise : client.perform(action, request)) as Client["perform"],
      bundleFileOf: (card) => client.bundleFileOf(card),
    }));
    contactNamed(root, "Bob")?.click();
    await expect.poll(() => conversationHeadOf(root)[0]).toBe("Bob");
    await say(root, "hi Bob");
    await expect.poll(() => sendNotesIn(root)).toEqual(["Sending."]);
    expect(messageFieldOf(root)?.closest("fieldset")?.disabled).toBe(false);

    contactNamed(root, "Carol")?.click();
    await expect.poll(() => conversationHeadOf(root)[0]).toBe("Carol");
    isSendHeld = false;
    heldSend.reject(new Error("the mailbox is not reached"));
    await say(root, "hi Carol");
    await expect.poll(() => textsAt(carol)).toEqual(["hi Carol"]);
    expect(alertsOf(root)).toEqual([]);

    contactNamed(root, "Bob")?.click();
    await expect.poll(() => alertsOf(root)).toEqual([expect.stringContaining("the mailbox is not reached")]);
    expect(messagesOf(root)).toEqual([["mine", "hi Bob"]]);
    expect(await textsAt(bob)).toEqual([]);

    buttonNamed(root, "Send it")?.click();
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => [alertsOf(root), sendNotesIn(root), sendsOfferedIn(root)]).toEqual([[], [], []]);
  });

  it("shows the identifier of each of two that have one name, beside the name and over the conversation", async () => {
    const { origin } = await startService();
    const { root, first, second } = await showWithContacts(origin, ["Sam", "Sam"]);
    const identifiers = [first, second].map(async (page) => shortNameOf((await writtenCardAt(page)).identifier.link));
    const [firstIdentifier, secondIdentifier] = await Promise.all(identifiers);
    expect(firstIdentifier).not.toBe(secondIdentifier);
    expect(contactNamesIn(root)).toEqual(["Sam", "Sam"]);
    expect(contactIdentifiersIn(root).sort()).toEqual([firstIdentifier, secondIdentifier].sort());

    const heads: (string | null)[][] = [];
    for (const button of contactButtonsIn(root)) {
      button.click();
      await expect.poll(() => button.getAttribute("aria-current")).toBe("true");
      heads.push(conversationHeadOf(root));
    }
    expect(heads).toEqual(contactIdentifiersIn(root).map((identifier) => ["Sam", identifier]));
  });
});

describe("the page of a chat that gave no card to one whose card its store holds", () => {
  it("lists the one whose card it recorded under Others by the name on the card, and under Contacts once a card of its own is written to them, which it sends once asked to", async () => {
    const { origin } = await startService();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await recordCardOf(bob, alice);
    const root = show(alice, origin);
    await expect.poll(() => othersIn(root)).toEqual(["Bob"]);
    expect(contactNamesIn(root)).toEqual([]);

    await writeOwnCard(alice, bob);
    await expect.poll(() => contactNamesIn(root)).toEqual(["Bob"]);
    expect(othersIn(root)).toEqual([]);
    await expect.poll(() => cardSendNotesIn(root)).toEqual(["No send of your card is recorded."]);
    expect(await namesOfCardsGivenTo(bob)).toEqual([]);

    cardSendsOfferedIn(root)[0]?.click();
    await expect.poll(() => namesOfCardsGivenTo(bob)).toEqual(["Alice"]);
    await expect.poll(() => [cardSendNotesIn(root), cardSendsOfferedIn(root)]).toEqual([[], []]);
  });

  async function showGivenCardOfBob(origin: string, sourceOver: (client: Client) => Source = (client) => client) {
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    await addContact(alice, bob);
    const root = show(alice, origin, sourceOver(alice.client));
    await expect.poll(() => othersIn(root)).toEqual(["Bob"]);
    otherNamed(root, "Bob")?.click();
    return { root, alice, bob };
  }

  it("sends its own card and then writes and sends the text once a text is written to one who gave it a card, and lists them under Contacts from then on", async () => {
    const { origin } = await startService();
    const performed: string[] = [];
    const namesOfActions = new Map<unknown, string>([
      [writeMessage, "write the card"],
      [sendMessage, "send"],
      [writeTextMessage, "write the text"],
    ]);
    const { root, bob } = await showGivenCardOfBob(origin, (client) => ({
      rowsOf: ((...parameters: Parameters<Client["rowsOf"]>) => client.rowsOf(...parameters)) as Client["rowsOf"],
      perform: (async (action, request) => {
        const name = namesOfActions.get(action);
        performed.push(`${name} starts`);
        const outcome = await client.perform(action, request);
        performed.push(`${name} ends`);
        return outcome;
      }) as Client["perform"],
      bundleFileOf: (card) => client.bundleFileOf(card),
    }));
    expect(contactNamesIn(root)).toEqual([]);

    await say(root, "hi Bob");
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => namesOfCardsGivenTo(bob)).toEqual(["Alice", "Bob"]);
    expect(performed.slice(0, 5)).toEqual([
      "write the card starts",
      "write the card ends",
      "send starts",
      "send ends",
      "write the text starts",
    ]);
    await expect.poll(() => [contactNamesIn(root), othersIn(root)]).toEqual([["Bob"], []]);
    expect(conversationHeadOf(root)[0]).toBe("Bob");
    expect(messagesOf(root)).toEqual([["mine", "hi Bob"]]);
    await expect.poll(() => [alertsOf(root), cardSendNotesIn(root), sendNotesIn(root)]).toEqual([[], [], []]);
  });

  it("writes and sends the text though the send of its own card fails, says so of the card and sends the card once asked to", async () => {
    const { origin } = await startService();
    let failedSendCount = 0;
    const { root, bob } = await showGivenCardOfBob(origin, (client) => ({
      rowsOf: ((...parameters: Parameters<Client["rowsOf"]>) => client.rowsOf(...parameters)) as Client["rowsOf"],
      perform: ((action, request) => {
        if (action !== sendMessage || failedSendCount > 0) return client.perform(action, request);
        failedSendCount += 1;
        return Promise.reject(new Error("the mailbox is not reached"));
      }) as Client["perform"],
      bundleFileOf: (card) => client.bundleFileOf(card),
    }));

    await say(root, "hi Bob");
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect
      .poll(() => alertsOf(root))
      .toEqual([expect.stringMatching(/your card is not known: the mailbox is not reached$/)]);
    expect(await namesOfCardsGivenTo(bob)).toEqual(["Bob"]);
    expect(sendsOfferedIn(root)).toEqual([]);

    cardSendsOfferedIn(root)[0]?.click();
    await expect.poll(() => namesOfCardsGivenTo(bob)).toEqual(["Alice", "Bob"]);
    await expect.poll(() => [alertsOf(root), cardSendNotesIn(root), cardSendsOfferedIn(root)]).toEqual([[], [], []]);
  });
});

describe("the page of a chat that one who gave it no card wrote to", () => {
  it("lists the one who wrote under Others by their identifier, and shows there what they wrote with no field to write back", async () => {
    const { origin } = await startService();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtService(bob.client, origin, "Bob");
    await makeCardAtService(alice.client, origin, "Alice");
    const root = show(alice, origin);
    await sayText(bob, alice, "hi Alice");

    const { identifier } = await writtenCardAt(bob);
    const shortName = shortNameOf(identifier.link);
    await expect.poll(() => othersIn(root)).toEqual([shortName]);
    expect(contactNamesIn(root)).toEqual([]);
    expect(messagesOf(root)).toEqual([]);

    buttonNamed(root, shortName)?.click();
    await expect.poll(() => messagesOf(root)).toEqual([["theirs", "hi Alice"]]);
    expect(messageFieldOf(root)).toBeNull();
  });
});
