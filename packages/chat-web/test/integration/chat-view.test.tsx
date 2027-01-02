import { once } from "node:events";
import { createServer } from "node:net";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { Worker as Thread, MessageChannel as ThreadMessageChannel } from "node:worker_threads";
import { Client, receiveBundleFile } from "@estoc/app";
import { portChannel } from "@estoc/channel";
import { textSchema } from "@estoc/chat";
import {
  chatMessagesList,
  givenCardsList,
  messageDeliveriesList,
  signedObjectsList,
  writtenCardsList,
} from "@estoc/chat/app";
import { cardSchema, messageSchema, recordCard } from "@estoc/correspondence";
import type { signatureSchema } from "@estoc/identity";
import { signObjectSchema } from "@estoc/keyring";
import { deliverBundleSchema } from "@estoc/mailbox";
import { type BlobAt, type DataObject, encodeObject, type TaggedObject } from "@estoc/object";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, assert, describe, expect, it, onTestFinished } from "vitest";
import { cardFragmentOf } from "../../src/card-link.ts";
import { ChatPage, type ChatSource } from "../../src/chat-page.ts";
import { ChatView } from "../../src/chat-view.tsx";
import { makeCardAtCarrier } from "../../src/start.ts";
import { type RunningCarrier, startCarrier } from "./carrier.ts";

async function startTestCarrier(): Promise<RunningCarrier> {
  const carrier = await startCarrier();
  onTestFinished(() => carrier.stop());
  return carrier;
}

interface Page {
  readonly client: Client;
}

// why: the runtime is in a thread of its own, as that of a page is in a worker: the `fetch` and the
// `WebSocket` that the actions and the trigger reach the carrier by are then those of Node and not of the DOM
// that this file runs with.
function startChatPage(): Page {
  const calls = new ThreadMessageChannel();
  const thread = new Thread(join(import.meta.dirname, "runtime-thread.ts"), {
    workerData: { calls: calls.port2 },
    transferList: [calls.port2],
  });
  const callsChannel = portChannel(calls.port1);
  onTestFinished(async () => {
    await thread.terminate();
    callsChannel.close();
  });
  return { client: new Client(callsChannel) };
}

function show({ client }: Page, carrierOrigin: string, source: ChatSource = client): HTMLElement {
  const root = document.createElement("div");
  document.body.append(root);
  const reactRoot = createRoot(root);
  // why: the page is shown before the test looks at it, while React otherwise renders it later.
  flushSync(() => reactRoot.render(<ChatView page={new ChatPage(source)} carrierOrigin={carrierOrigin} />));
  onTestFinished(() => {
    reactRoot.unmount();
    root.remove();
  });
  return root;
}

// why: the compiler refuses `===` between an action of any schemas and one of the schemas it is told.
const isSameAction = (one: object, other: object) => one === other;

const buttonNamed = (root: HTMLElement, name: string) =>
  Array.from(root.querySelectorAll("button")).find((button) => button.textContent === name);
const alertsOf = (root: HTMLElement) =>
  Array.from(root.querySelectorAll("[role=alert]"))
    .filter((alert) => alert.closest("[hidden]") === null)
    .map((alert) => alert.textContent);
const textsOf = (root: HTMLElement, selector: string) =>
  Array.from(root.querySelectorAll(selector), (element) => element.textContent);
const contactNamesIn = (root: HTMLElement) => textsOf(root, "nav[aria-label='Contacts'] .name");
const contactIdentitiesIn = (root: HTMLElement) => textsOf(root, "nav[aria-label='Contacts'] .muted");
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
const shortNameOf = (identity: string) => `${identity.slice(0, 15)}…`;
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

async function showStarted(page: Page, carrierOrigin: string, name: string): Promise<HTMLElement> {
  await makeCardAtCarrier(page.client, carrierOrigin, name);
  const root = show(page, carrierOrigin);
  await expect.poll(() => root.querySelector("h1")?.textContent).toBe(name);
  return root;
}

async function writtenCardAt({ client }: Page) {
  const [writtenCard] = (await (await client.snapshot()).pageOf(writtenCardsList, 0)).rows;
  assert.exists(writtenCard);
  const { identity, card, mailbox } = writtenCard.data;
  return {
    identity: await writtenCard.readLinkedBlob(identity.link),
    card: await writtenCard.readLinkedBlob(card.link),
    mailbox: await writtenCard.readLinkedBlob(mailbox.link),
    file: await client.bundleFileOf(await writtenCard.readLinkedObject(card.link)),
  };
}

async function recordCardOf(other: Page, { client }: Page) {
  const { file } = await writtenCardAt(other);
  const receivedBundle = (await client.perform(receiveBundleFile, { file })).result;
  const root = await receivedBundle.readLinkedBlob(receivedBundle.data.root.link);
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: `recordCard` reads the root as a card of `signatureSchema`, and refuses one of another schema.
  await client.perform(recordCard, { card: root as BlobAt<DataObject<typeof signatureSchema>> });
  return root;
}

async function sign({ client }: Page, object: TaggedObject) {
  const [writtenCard] = (await (await client.snapshot()).pageOf(writtenCardsList, 0)).rows;
  assert.exists(writtenCard);
  const identity = await writtenCard.readLinkedBlob(writtenCard.data.identity.link);
  const request = encodeObject(signObjectSchema, { identity, object });
  await client.writeRoot(request);
  const signedObject = (await (await client.snapshot()).pageOf(signedObjectsList, 0)).rows.find(
    ({ data }) => data.request.link === request.link,
  );
  assert.exists(signedObject);
  return signedObject.readLinkedBlob(signedObject.data.signature.link);
}

const writeMessage = async (page: Page, to: Page, body: BlobAt<TaggedObject>) =>
  sign(page, encodeObject(messageSchema, { to: (await writtenCardAt(to)).identity, body, at: Date.now() }));

const writeOwnCard = async (page: Page, to: Page) => writeMessage(page, to, (await writtenCardAt(page)).card);

const writeText = (page: Page, to: Page, text: string) => writeMessage(page, to, encodeObject(textSchema, { text }));

const deliveriesAt = async ({ client }: Page) =>
  (await (await client.snapshot()).pageOf(messageDeliveriesList, 0)).rows.map(({ data }) => data);

async function send({ link }: BlobAt<DataObject<typeof signatureSchema>>, page: Page): Promise<void> {
  const delivery = (await deliveriesAt(page)).find(({ message }) => message.link === link);
  assert.exists(delivery);
  const [bundle, mailbox] = [
    await page.client.readBlob(delivery.message.link),
    await page.client.readBlob(delivery.mailbox.link),
  ];
  await page.client.writeRoot(encodeObject(deliverBundleSchema, { bundle, mailbox }));
}

async function addContact(other: Page, page: Page): Promise<void> {
  await recordCardOf(other, page);
  await send(await writeOwnCard(page, other), page);
}

async function giveLaterCard(page: Page, to: Page, name: string): Promise<void> {
  const [{ mailbox, identity }, recipient] = [await writtenCardAt(page), await writtenCardAt(to)];
  await expect
    .poll(async () =>
      (await (await page.client.snapshot()).pageOf(givenCardsList, 0)).rows.some(
        ({ data }) => data.from.link === recipient.identity.link && data.to.link === identity.link,
      ),
    )
    .toBe(true);
  const card = await sign(page, encodeObject(cardSchema, { name, mailbox, at: Date.now() }));
  await send(await writeMessage(page, to, card), page);
}

const givenCardNamesIn = async ({ client }: Page) =>
  (await (await client.snapshot()).pageOf(givenCardsList, 0)).rows.map(({ data }) => data.name).sort();

async function sayText(page: Page, to: Page, text: string): Promise<void> {
  await recordCardOf(to, page);
  await send(await writeText(page, to, text), page);
}

const textsAt = async ({ client }: Page) =>
  (await (await client.snapshot()).pageOf(chatMessagesList, 0)).rows.map(({ data }) => data.text);

async function say(root: HTMLElement, text: string): Promise<void> {
  await expect.poll(() => messageFieldOf(root)).not.toBeNull();
  const field = messageFieldOf(root);
  assert.exists(field);
  field.value = text;
  sendOfShownFormIn(root)?.click();
}

async function pickContact(root: HTMLElement, name: string): Promise<void> {
  await expect.poll(() => contactNamed(root, name)).toBeDefined();
  contactNamed(root, name)?.click();
  await expect.poll(() => conversationHeadOf(root)[0]).toBe(name);
}

const addOf = (root: HTMLElement) => ({
  contacts: contactNamesIn(root).sort(),
  shownName: root.querySelector(".conversation h2")?.textContent,
  isAsking: buttonNamed(root, "Add to contacts") !== undefined,
  fragment: location.hash,
});

// why: the address of a page holds the next card before `hashchange` is dispatched. A listener that is added
// before those of the page keeps the event from them here, and the page is told once it is released.
function holdHashChangeTo(fragment: string) {
  const arrival = Promise.withResolvers<void>();
  const hold = (event: Event) => {
    if (location.hash !== fragment) return;
    event.stopImmediatePropagation();
    arrival.resolve();
  };
  window.addEventListener("hashchange", hold);
  onTestFinished(() => window.removeEventListener("hashchange", hold));
  return {
    arrival: arrival.promise,
    release() {
      window.removeEventListener("hashchange", hold);
      window.dispatchEvent(new Event("hashchange"));
    },
  };
}

afterEach(() => {
  location.hash = "";
});

describe("the page of a chat whose store has written no card", () => {
  it("asks for a name, and shows the name and a link of the card that it makes once it starts", async () => {
    const { origin } = await startTestCarrier();
    const page = startChatPage();
    const root = show(page, origin);
    await start(root, "Alice");
    await expect.poll(() => root.querySelector("h1")?.textContent).toBe("Alice");
    const { file } = await writtenCardAt(page);
    expect(cardLinkOf(root)).toBe(`${location.origin}${location.pathname}${cardFragmentOf(file)}`);
    expect(buttonNamed(root, "Start")).toBeUndefined();
  });

  it("shows an alert when the carrier is not reached, and asks for the name again with no card written", async () => {
    const { origin, stop } = await startTestCarrier();
    await stop();
    const page = startChatPage();
    const root = show(page, origin);
    await start(root, "Alice");
    await expect.poll(() => alertsOf(root)).toHaveLength(1);
    expect(buttonNamed(root, "Start")).toBeDefined();
    expect((await (await page.client.snapshot()).pageOf(writtenCardsList, 0)).rows).toEqual([]);
  });
});

describe("the page of a chat that is opened at the link of a card", () => {
  it("lists the one the card is of among the contacts once it is asked to add it, gives them its own card, shows the conversation with them and takes the card out of the address", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    const root = await showStarted(alice, origin, "Alice");
    expect(contactNamesIn(root)).toEqual([]);

    buttonNamed(root, "Add to contacts")?.click();
    await expect
      .poll(() => addOf(root))
      .toEqual({ contacts: ["Bob"], shownName: "Bob", isAsking: false, fragment: "" });
    await expect.poll(() => givenCardNamesIn(bob)).toEqual(["Alice"]);
    await expect.poll(() => cardSendNotesIn(root)).toEqual([]);
  });

  it("says that a link which holds a signature over what is no card adds no contact, keeps asking and keeps the conversation that is shown", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    await recordCardOf(alice, bob);
    const message = await writeOwnCard(bob, alice);
    const fragment = cardFragmentOf(await bob.client.bundleFileOf(await bob.client.readObject(message.link)));
    location.hash = fragment;
    const root = show(alice, origin);
    await pickContact(root, "Bob");

    buttonNamed(root, "Add to contacts")?.click();
    await expect.poll(() => alertsOf(root)).toHaveLength(1);
    expect(buttonNamed(root, "Add to contacts")).toBeDefined();
    expect(location.hash).toBe(fragment);
    expect(contactNamesIn(root)).toEqual(["Bob"]);
    expect(root.querySelector(".conversation h2")?.textContent).toBe("Bob");
  });

  it("adds the card that it was asked to add and keeps asking about the card that the address came to hold meanwhile", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob, carol] = [startChatPage(), startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(carol.client, origin, "Carol");
    const carolFragment = cardFragmentOf((await writtenCardAt(carol)).file);
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    const root = await showStarted(alice, origin, "Alice");

    buttonNamed(root, "Add to contacts")?.click();
    location.hash = carolFragment;
    await expect.poll(() => contactNamesIn(root)).toEqual(["Bob"]);
    expect(location.hash).toBe(carolFragment);

    await expect.poll(() => buttonNamed(root, "Add to contacts")?.closest("fieldset")?.disabled).toBe(false);
    buttonNamed(root, "Add to contacts")?.click();
    await expect
      .poll(() => addOf(root))
      .toEqual({ contacts: ["Bob", "Carol"], shownName: "Carol", isAsking: false, fragment: "" });
  });

  it("adds the card that it was asked to add and keeps the card that the address holds before the page is told of it", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob, carol] = [startChatPage(), startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(carol.client, origin, "Carol");
    const carolFragment = cardFragmentOf((await writtenCardAt(carol)).file);
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    const heldHashChange = holdHashChangeTo(carolFragment);
    const root = await showStarted(alice, origin, "Alice");
    const askingOfBob = buttonNamed(root, "Add to contacts");

    askingOfBob?.click();
    location.hash = carolFragment;
    await heldHashChange.arrival;
    await expect.poll(() => contactNamesIn(root)).toEqual(["Bob"]);
    await expect.poll(() => askingOfBob?.closest("fieldset")?.disabled).toBe(false);
    expect(buttonNamed(root, "Add to contacts")).toBe(askingOfBob);
    expect(location.hash).toBe(carolFragment);

    heldHashChange.release();
    await expect.poll(() => buttonNamed(root, "Add to contacts")).not.toBe(askingOfBob);
    buttonNamed(root, "Add to contacts")?.click();
    await expect
      .poll(() => addOf(root))
      .toEqual({ contacts: ["Bob", "Carol"], shownName: "Carol", isAsking: false, fragment: "" });
  });

  it("adds no card when it is asked to while the address holds a card that the page is not told of yet, and adds that card once told of it", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob, carol] = [startChatPage(), startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(carol.client, origin, "Carol");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    const carolFragment = cardFragmentOf((await writtenCardAt(carol)).file);
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    const heldHashChange = holdHashChangeTo(carolFragment);
    let performCount = 0;
    const root = show(alice, origin, {
      snapshot: () => alice.client.snapshot(),
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: (action, request) => {
        performCount += 1;
        return alice.client.perform(action, request);
      },
      writeRoot: (root) => alice.client.writeRoot(root),
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await expect.poll(() => buttonNamed(root, "Add to contacts")).toBeDefined();
    const askingOfBob = buttonNamed(root, "Add to contacts");

    location.hash = carolFragment;
    await heldHashChange.arrival;
    askingOfBob?.click();
    expect(performCount).toBe(0);

    heldHashChange.release();
    await expect.poll(() => buttonNamed(root, "Add to contacts")).not.toBe(askingOfBob);
    buttonNamed(root, "Add to contacts")?.click();
    await expect
      .poll(() => addOf(root))
      .toEqual({ contacts: ["Carol"], shownName: "Carol", isAsking: false, fragment: "" });
    await expect.poll(() => givenCardNamesIn(carol)).toEqual(["Alice"]);
  });

  it("takes the card out of the address and adds no contact once the card is declined", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    const root = await showStarted(alice, origin, "Alice");

    buttonNamed(root, "Not now")?.click();
    await expect.poll(() => buttonNamed(root, "Add to contacts")).toBeUndefined();
    expect(location.hash).toBe("");
    expect(contactNamesIn(root)).toEqual([]);
  });

  it("says why a fragment that holds no card is not added, and keeps asking", async () => {
    const { origin } = await startTestCarrier();
    location.hash = "#bm90IGEgY2FyZA";
    const root = await showStarted(startChatPage(), origin, "Alice");

    buttonNamed(root, "Add to contacts")?.click();
    await expect.poll(() => alertsOf(root)).toHaveLength(1);
    expect(buttonNamed(root, "Add to contacts")).toBeDefined();
  });

  it("asks to add a card that the address comes to hold while the page is shown", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    const root = await showStarted(alice, origin, "Alice");
    expect(buttonNamed(root, "Add to contacts")).toBeUndefined();

    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    await expect.poll(() => buttonNamed(root, "Add to contacts")).toBeDefined();
  });

  it("says why when the lists are not read after its own card is written, and gives the card and takes the other out of the address once they are read again", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    const fragment = cardFragmentOf((await writtenCardAt(bob)).file);
    location.hash = fragment;
    let areListsRead = true;
    const root = show(alice, origin, {
      snapshot: () => (areListsRead ? alice.client.snapshot() : Promise.reject(new Error("the list is not read"))),
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: (action, request) => alice.client.perform(action, request),
      writeRoot: async (root) => {
        await alice.client.writeRoot(root);
        if (root.type === signObjectSchema.link) areListsRead = false;
      },
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await expect.poll(() => buttonNamed(root, "Add to contacts")).toBeDefined();

    buttonNamed(root, "Add to contacts")?.click();
    await expect.poll(() => alertsOf(root)).toEqual(["the list is not read"]);
    expect(buttonNamed(root, "Add to contacts")?.closest("fieldset")?.disabled).toBe(true);
    expect(location.hash).toBe(fragment);
    expect(await givenCardNamesIn(bob)).toEqual([]);

    areListsRead = true;
    buttonNamed(root, "Read again")?.click();
    await expect
      .poll(() => addOf(root))
      .toEqual({ contacts: ["Bob"], shownName: "Bob", isAsking: false, fragment: "" });
    await expect.poll(() => givenCardNamesIn(bob)).toEqual(["Alice"]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("reads for the card it adds once a reading asked for before it has ended, and then shows a later text with what is typed kept", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob, carol] = [startChatPage(), startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(carol.client, origin, "Carol");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    let heldReading: { readonly start: PromiseWithResolvers<void>; readonly end: Promise<void> } | undefined;
    let isHoldingReading = false;
    let snapshotCountWhileHolding = 0;
    const recordOfBob = Promise.withResolvers<void>();
    const root = show(alice, origin, {
      snapshot: async () => {
        if (isHoldingReading) snapshotCountWhileHolding += 1;
        const snapshot = await alice.client.snapshot();
        const currentReading = heldReading;
        if (currentReading === undefined) return snapshot;
        heldReading = undefined;
        isHoldingReading = true;
        currentReading.start.resolve();
        await currentReading.end;
        isHoldingReading = false;
        return snapshot;
      },
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: async (action, request) => {
        const answer = await alice.client.perform(action, request);
        if (isSameAction(action, recordCard)) recordOfBob.resolve();
        return answer;
      },
      writeRoot: (root) => alice.client.writeRoot(root),
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await expect.poll(() => buttonNamed(root, "Add to contacts")).toBeDefined();
    const earlierReadingEnd = Promise.withResolvers<void>();
    const earlierReadingStart = Promise.withResolvers<void>();
    heldReading = { start: earlierReadingStart, end: earlierReadingEnd.promise };
    await recordCardOf(carol, alice);
    await earlierReadingStart.promise;

    buttonNamed(root, "Add to contacts")?.click();
    await recordOfBob.promise;
    // why: the page asks for the reading of the card in the microtasks that follow its record, which have run by
    // the next task, so a snapshot asked for ahead of the reading that is held is counted.
    await setImmediate();
    earlierReadingEnd.resolve();
    await expect.poll(() => [contactNamesIn(root), othersIn(root)]).toEqual([["Bob"], ["Carol"]]);
    expect(snapshotCountWhileHolding).toBe(0);
    await expect.poll(() => givenCardNamesIn(bob)).toEqual(["Alice"]);

    await pickContact(root, "Bob");
    const field = messageFieldOf(root);
    assert.exists(field);
    field.value = "a draft for Bob";
    await sayText(bob, alice, "hello Alice");
    await expect.poll(() => messagesOf(root)).toEqual([["theirs", "hello Alice"]]);
    expect(messageFieldOf(root)).toBe(field);
    expect(field.value).toBe("a draft for Bob");
  });
});

describe("the page of a chat with a contact", () => {
  it("shows a text as its own once it is written, empties the field, and the mailbox of the contact takes the text", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const root = show(alice, origin);
    await pickContact(root, "Bob");

    await say(root, "hi Bob");
    await expect.poll(() => [messagesOf(root), messageFieldOf(root)?.value]).toEqual([[["mine", "hi Bob"]], ""]);
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => sendNotesIn(root)).toEqual([]);
    expect(sendsOfferedIn(root)).toEqual([]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("shows a text that the contact sent once the store receives it, with nothing done on the page", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const root = show(alice, origin);
    await pickContact(root, "Bob");

    await sayText(bob, alice, "hi Alice");
    await expect.poll(() => messagesOf(root)).toEqual([["theirs", "hi Alice"]]);
    expect([sendNotesIn(root), sendsOfferedIn(root)]).toEqual([[], []]);
  });

  it("says of a text that was written and not sent that no send of it is recorded, and sends it to the contact once asked to", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    await writeText(alice, bob, "hi Bob");
    const root = show(alice, origin);
    await pickContact(root, "Bob");

    await expect.poll(() => sendNotesIn(root)).toEqual(["No send of this message is recorded."]);
    expect(alertsOf(root)).toEqual([]);
    expect(await textsAt(bob)).toEqual([]);

    buttonNamed(root, "Send it")?.click();
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => [sendNotesIn(root), sendsOfferedIn(root)]).toEqual([[], []]);
  });

  it("says of a text that it is being sent from when the page asks for that until the lists show what came of it", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const release = Promise.withResolvers<void>();
    const root = show(alice, origin, {
      snapshot: () => alice.client.snapshot(),
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: (action, request) => alice.client.perform(action, request),
      writeRoot: async (root) => {
        if (root.type === deliverBundleSchema.link) await release.promise;
        return alice.client.writeRoot(root);
      },
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await pickContact(root, "Bob");
    const shownOfSends: string[] = [];
    const observer = new MutationObserver(() => shownOfSends.push(...sendNotesIn(root), ...sendsOfferedIn(root)));
    observer.observe(root, { childList: true, subtree: true });
    onTestFinished(() => observer.disconnect());

    await say(root, "hi Bob");
    await expect.poll(() => [messageFieldOf(root)?.value, sendNotesIn(root)]).toEqual(["", ["Sending."]]);
    expect(await textsAt(bob)).toEqual([]);
    release.resolve();
    await expect.poll(() => sendNotesIn(root)).toEqual([]);
    expect(await deliveriesAt(alice)).toContainEqual(expect.objectContaining({ isAccepted: true }));
    expect(new Set(shownOfSends)).toEqual(new Set(["Sending."]));
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
  });

  it("says of a text whose mailbox is not reached that the mailbox is not known to have taken it, and sends it once asked to after the mailbox is reached again, and not before", async () => {
    const { origin, pause, resume } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const root = show(alice, origin);
    await pickContact(root, "Bob");
    await pause();

    await say(root, "hi Bob");
    await expect.poll(() => alertsOf(root)).toEqual([expect.stringContaining("is not known")]);
    expect(messagesOf(root)).toEqual([["mine", "hi Bob"]]);
    expect(sendsOfferedIn(root)).toEqual(["Send it"]);

    await resume();
    await say(root, "lunch at noon?");
    await expect.poll(() => textsAt(bob)).toEqual(["lunch at noon?"]);
    await expect.poll(() => sendsOfferedIn(root)).toEqual(["Send it"]);
    expect(alertsOf(root)).toEqual([expect.stringContaining("is not known")]);

    buttonNamed(root, "Send it")?.click();
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob", "lunch at noon?"]);
    await expect.poll(() => [alertsOf(root), sendNotesIn(root), sendsOfferedIn(root)]).toEqual([[], [], []]);
  });

  it("says of a text that is longer than the mailbox of the contact takes that the mailbox did not take it, and why", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const root = show(alice, origin);
    await pickContact(root, "Bob");

    await say(root, "a".repeat(1 << 20));
    await expect
      .poll(() => alertsOf(root))
      .toEqual(["Its mailbox did not take a send of this message: the mailbox's server answered 413"]);
    expect(sendsOfferedIn(root)).toEqual(["Send it"]);
  });

  it("keeps a text in its field until the lists show it, and sends it and empties the field then", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    let heldReadings: Promise<void> | undefined;
    const root = show(alice, origin, {
      snapshot: async () => {
        await heldReadings;
        return alice.client.snapshot();
      },
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: (action, request) => alice.client.perform(action, request),
      writeRoot: (root) => alice.client.writeRoot(root),
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await pickContact(root, "Bob");
    const release = Promise.withResolvers<void>();
    heldReadings = release.promise;

    await say(root, "hi Bob");
    await expect.poll(() => textsAt(alice)).toEqual(["hi Bob"]);
    expect(messageFieldOf(root)?.value).toBe("hi Bob");
    expect(messageFieldOf(root)?.closest("fieldset")?.disabled).toBe(true);
    expect(await textsAt(bob)).toEqual([]);

    release.resolve();
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => [messagesOf(root), messageFieldOf(root)?.value]).toEqual([[["mine", "hi Bob"]], ""]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("keeps a text and says why when the lists are not read after it is written, and sends it once they are read again", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    let areListsRead = true;
    const root = show(alice, origin, {
      snapshot: () => (areListsRead ? alice.client.snapshot() : Promise.reject(new Error("the list is not read"))),
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: (action, request) => alice.client.perform(action, request),
      writeRoot: (root) => alice.client.writeRoot(root),
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await pickContact(root, "Bob");
    areListsRead = false;

    await say(root, "hi Bob");
    await expect.poll(() => alertsOf(root)).toEqual(["the list is not read"]);
    expect(messageFieldOf(root)?.value).toBe("hi Bob");
    expect(messageFieldOf(root)?.closest("fieldset")?.disabled).toBe(true);
    expect(await textsAt(bob)).toEqual([]);

    areListsRead = true;
    buttonNamed(root, "Read again")?.click();
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => [messagesOf(root), messageFieldOf(root)?.value]).toEqual([[["mine", "hi Bob"]], ""]);
    expect(await textsAt(alice)).toEqual(["hi Bob"]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("says of a text whose request to be sent fails to be written that no send of it is recorded, and why, and nothing of it at another text", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    let isWriting = false;
    const root = show(alice, origin, {
      snapshot: () => alice.client.snapshot(),
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: (action, request) => alice.client.perform(action, request),
      writeRoot: async (root) => {
        if (root.type === deliverBundleSchema.link && !isWriting) throw new Error("the store is not written");
        await alice.client.writeRoot(root);
      },
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await pickContact(root, "Bob");

    await say(root, "hi Bob");
    await expect.poll(() => alertsOf(root)).toEqual(["the store is not written"]);
    isWriting = true;
    await expect.poll(() => messageFieldOf(root)?.value).toBe("");
    await say(root, "lunch at noon?");
    await expect.poll(() => textsAt(bob)).toEqual(["lunch at noon?"]);
    await expect
      .poll(() => textsOf(root, ".message"))
      .toEqual([
        expect.stringMatching(/^hi Bob.*No send of this message is recorded\.the store is not writtenSend it$/),
        expect.not.stringContaining("the store is not written"),
      ]);

    buttonNamed(root, "Send it")?.click();
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob", "lunch at noon?"]);
    await expect.poll(() => [alertsOf(root), sendsOfferedIn(root)]).toEqual([[], []]);
  });

  it("says of a text that is still to have an outcome when the page is told that its send failed that no outcome is recorded yet, and why, and offers no other send", async () => {
    const { origin, pause } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const root = show(alice, origin, {
      snapshot: () => alice.client.snapshot(),
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: (action, request) => alice.client.perform(action, request),
      writeRoot: async (root) => {
        if (root.type !== deliverBundleSchema.link) return alice.client.writeRoot(root);
        void alice.client.writeRoot(root).catch(() => undefined);
        await expect
          .poll(() => deliveriesAt(alice))
          .toContainEqual(expect.objectContaining({ awaitedBundle: expect.anything() }));
        throw new Error("the disk is full");
      },
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await pickContact(root, "Bob");
    await pause();
    // why: what takes the connection at the address of the carrier answers nothing, so the send has no outcome.
    const silentServer = createServer().listen(Number(new URL(origin).port), "127.0.0.1");
    onTestFinished(() => void silentServer.close());
    await once(silentServer, "listening");

    await say(root, "hi Bob");
    await expect.poll(() => alertsOf(root)).toEqual(["the disk is full"]);
    expect([sendNotesIn(root), sendsOfferedIn(root)]).toEqual([
      ["A send of this message is recorded, and no outcome of it yet. If none comes, load the page again."],
      [],
    ]);
  });
});

describe("the page of a chat with two contacts", () => {
  async function showWithContacts(
    origin: string,
    names: readonly [string, string],
    sourceOver: (client: Client) => ChatSource = (client) => client,
  ) {
    const [alice, first, second] = [startChatPage(), startChatPage(), startChatPage()];
    await makeCardAtCarrier(first.client, origin, names[0]);
    await makeCardAtCarrier(second.client, origin, names[1]);
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(first, alice);
    await addContact(second, alice);
    const root = show(alice, origin, sourceOver(alice.client));
    await expect.poll(() => contactNamesIn(root)).toHaveLength(2);
    return { root, alice, first, second };
  }

  it("shows no conversation until one is picked, and keeps the one picked with what is typed there once a later card lists the other before it", async () => {
    const { origin } = await startTestCarrier();
    const { root, alice, second: carol } = await showWithContacts(origin, ["Bob", "Carol"]);
    expect(conversationHeadOf(root)).toEqual([]);
    expect(messageFieldOf(root)).toBeNull();

    await pickContact(root, "Bob");
    const field = messageFieldOf(root);
    assert.exists(field);
    field.value = "a draft for Bob";
    await giveLaterCard(carol, alice, "Aaron");
    await expect.poll(() => contactNamesIn(root)).toEqual(["Aaron", "Bob"]);
    expect(conversationHeadOf(root)[0]).toBe("Bob");
    expect(messageFieldOf(root)).toBe(field);
    expect(field.value).toBe("a draft for Bob");
  });

  it("shows an empty field for one contact while what was typed for the other is kept for that other, and writes to the one picked", async () => {
    const { origin } = await startTestCarrier();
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
    const { origin } = await startTestCarrier();
    const heldWriting = Promise.withResolvers<never>();
    const writingRequest = Promise.withResolvers<void>();
    let isWritingHeld = true;
    const {
      root,
      first: bob,
      second: carol,
    } = await showWithContacts(origin, ["Bob", "Carol"], (client) => ({
      snapshot: () => client.snapshot(),
      readHeadOtherThan: (name) => client.readHeadOtherThan(name),
      perform: (action, request) => client.perform(action, request),
      writeRoot: (root) => {
        if (!isWritingHeld) return client.writeRoot(root);
        writingRequest.resolve();
        return heldWriting.promise;
      },
      bundleFileOf: (card) => client.bundleFileOf(card),
      readBlob: (link) => client.readBlob(link),
    }));
    contactNamed(root, "Bob")?.click();
    await expect.poll(() => conversationHeadOf(root)[0]).toBe("Bob");
    await say(root, "hi Bob");
    await expect.poll(() => messageFieldOf(root)?.closest("fieldset")?.disabled).toBe(true);
    // why: the page reads what a request links to before it writes the request, which is held from then on.
    await writingRequest.promise;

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

  it("says what came of a send that ends while the other contact is shown once the first is picked again", async () => {
    const { origin, pause } = await startTestCarrier();
    const { root } = await showWithContacts(origin, ["Bob", "Carol"]);
    contactNamed(root, "Bob")?.click();
    await expect.poll(() => conversationHeadOf(root)[0]).toBe("Bob");
    await pause();
    await say(root, "hi Bob");
    await expect.poll(() => messageFieldOf(root)?.value).toBe("");
    expect(messageFieldOf(root)?.closest("fieldset")?.disabled).toBe(false);

    contactNamed(root, "Carol")?.click();
    await expect.poll(() => conversationHeadOf(root)[0]).toBe("Carol");
    expect([messagesOf(root), alertsOf(root)]).toEqual([[], []]);

    contactNamed(root, "Bob")?.click();
    await expect.poll(() => alertsOf(root)).toEqual([expect.stringContaining("is not known")]);
    expect(messagesOf(root)).toEqual([["mine", "hi Bob"]]);
  });

  it("shows the identity of each of two that have one name, beside the name and over the conversation", async () => {
    const { origin } = await startTestCarrier();
    const { root, first, second } = await showWithContacts(origin, ["Sam", "Sam"]);
    const identities = [first, second].map(async (page) => shortNameOf((await writtenCardAt(page)).identity.link));
    const [firstIdentity, secondIdentity] = await Promise.all(identities);
    expect(firstIdentity).not.toBe(secondIdentity);
    expect(contactNamesIn(root)).toEqual(["Sam", "Sam"]);
    expect(contactIdentitiesIn(root).sort()).toEqual([firstIdentity, secondIdentity].sort());

    const heads: (string | null)[][] = [];
    for (const button of contactButtonsIn(root)) {
      button.click();
      await expect.poll(() => button.getAttribute("aria-current")).toBe("true");
      heads.push(conversationHeadOf(root));
    }
    expect(heads).toEqual(contactIdentitiesIn(root).map((identity) => ["Sam", identity]));
  });
});

describe("the page of a chat that gave no card to one whose card its store holds", () => {
  it("lists the one whose card it recorded under Others by the name on the card, and under Contacts once a card of its own is written to them, which it sends once asked to", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await recordCardOf(bob, alice);
    const root = show(alice, origin);
    await expect.poll(() => othersIn(root)).toEqual(["Bob"]);
    expect(contactNamesIn(root)).toEqual([]);
    otherNamed(root, "Bob")?.click();

    await writeOwnCard(alice, bob);
    await expect.poll(() => [contactNamesIn(root), othersIn(root)]).toEqual([["Bob"], []]);
    await expect.poll(() => cardSendNotesIn(root)).toEqual(["No send of your card is recorded."]);
    expect(await givenCardNamesIn(bob)).toEqual([]);

    cardSendsOfferedIn(root)[0]?.click();
    await expect.poll(() => givenCardNamesIn(bob)).toEqual(["Alice"]);
    await expect.poll(() => [cardSendNotesIn(root), cardSendsOfferedIn(root)]).toEqual([[], []]);
  });

  it("writes and sends each text to one who gave it a card with no card of its own given, and lists them under Contacts from the first text on", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(alice, bob);
    const root = show(alice, origin);
    await expect.poll(() => othersIn(root)).toEqual(["Bob"]);
    expect(contactNamesIn(root)).toEqual([]);
    otherNamed(root, "Bob")?.click();

    await say(root, "hi Bob");
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => [contactNamesIn(root), othersIn(root)]).toEqual([["Bob"], []]);
    expect(conversationHeadOf(root)[0]).toBe("Bob");
    await say(root, "lunch at noon?");
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob", "lunch at noon?"]);
    expect(await givenCardNamesIn(alice)).toEqual(["Bob"]);
    await expect.poll(() => [alertsOf(root), cardSendNotesIn(root), sendNotesIn(root)]).toEqual([[], [], []]);
  });
});

describe("the page of a chat that one who gave it no card wrote to", () => {
  it("lists the one who wrote under Others by their identity, and shows there what they wrote with no field to write back", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    const root = show(alice, origin);
    await sayText(bob, alice, "hi Alice");

    const { identity } = await writtenCardAt(bob);
    const shortName = shortNameOf(identity.link);
    await expect.poll(() => othersIn(root)).toEqual([shortName]);
    expect(contactNamesIn(root)).toEqual([]);
    expect(messagesOf(root)).toEqual([]);

    buttonNamed(root, shortName)?.click();
    await expect.poll(() => messagesOf(root)).toEqual([["theirs", "hi Alice"]]);
    expect(messageFieldOf(root)).toBeNull();
  });
});
