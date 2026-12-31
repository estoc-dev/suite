import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { Worker as Thread, MessageChannel as ThreadMessageChannel } from "node:worker_threads";
import { Client, receiveBundleFile } from "@estoc/app";
import { portChannel } from "@estoc/channel";
import { writeTextMessage } from "@estoc/chat";
import { chatMessagesList, dispatchesList, givenCardsList, writtenCardsList } from "@estoc/chat/app";
import { makeCard, recordCard, sendMessageAgain, writeMessage } from "@estoc/correspondence";
import type { signatureSchema } from "@estoc/identity";
import type { BlobAt, DataObject } from "@estoc/object";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, assert, describe, expect, it, onTestFinished } from "vitest";
import { cardFragmentOf } from "../../src/card-link.ts";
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

type Source = Pick<Client, "snapshot" | "readHeadOtherThan" | "perform" | "bundleFileOf" | "readBlob">;

function show({ client }: Page, carrierOrigin: string, source: Source = client): HTMLElement {
  const root = document.createElement("div");
  document.body.append(root);
  const reactRoot = createRoot(root);
  // why: the page is shown before the test looks at it, while React otherwise renders it later.
  flushSync(() => reactRoot.render(<ChatView source={source} carrierOrigin={carrierOrigin} />));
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
const readShownFormAlert = (root: HTMLElement) =>
  messageFieldOf(root)?.closest("form")?.querySelector("[role=alert]")?.textContent;
const sendNotesIn = (root: HTMLElement) => textsOf(root, ".message .note");
const cardSendNotesIn = (root: HTMLElement) => textsOf(root, ".given-cards .note");

const readingRetryWaitOptions = { timeout: 5000 };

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
  const { signedIdentity, identifier, card, mailbox } = writtenCard.data;
  return {
    signedIdentity: await writtenCard.readLinkedBlob(signedIdentity.link),
    identifier: await writtenCard.readLinkedBlob(identifier.link),
    card: await writtenCard.readLinkedBlob(card.link),
    mailbox: await writtenCard.readLinkedBlob(mailbox.link),
    file: await client.bundleFileOf(await writtenCard.readLinkedObject(card.link)),
  };
}

async function recordCardOf(other: Page, { client }: Page) {
  const { file } = await writtenCardAt(other);
  const received = (await client.perform(receiveBundleFile, { file })).result;
  const root = await received.readLinkedBlob(received.data.root.link);
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: `recordCard` reads the root as a card of `signatureSchema`, and refuses one of another schema.
  await client.perform(recordCard, { card: root as BlobAt<DataObject<typeof signatureSchema>> });
  return root;
}

async function writeOwnCard(page: Page, to: Page) {
  const { signedIdentity, card } = await writtenCardAt(page);
  const request = { actor: signedIdentity, to: (await writtenCardAt(to)).identifier, body: card };
  const written = (await page.client.perform(writeMessage, request)).result;
  return written.readLinkedBlob(written.data.message.link);
}

async function addContact(other: Page, page: Page): Promise<void> {
  await recordCardOf(other, page);
  await writeOwnCard(page, other);
}

async function giveLaterCard(page: Page, to: Page, name: string): Promise<void> {
  const [{ signedIdentity, mailbox, identifier }, recipient] = [await writtenCardAt(page), await writtenCardAt(to)];
  await expect
    .poll(async () =>
      (await (await page.client.snapshot()).pageOf(givenCardsList, 0)).rows.some(
        ({ data }) => data.from.link === recipient.identifier.link && data.to.link === identifier.link,
      ),
    )
    .toBe(true);
  const made = (await page.client.perform(makeCard, { actor: signedIdentity, name, mailbox })).result;
  const request = {
    actor: signedIdentity,
    to: recipient.identifier,
    body: await made.readLinkedBlob(made.data.card.link),
  };
  await page.client.perform(writeMessage, request);
}

const givenCardNamesIn = async ({ client }: Page) =>
  (await (await client.snapshot()).pageOf(givenCardsList, 0)).rows.map(({ data }) => data.name).sort();

async function sayText(page: Page, to: Page, text: string): Promise<void> {
  const { signedIdentity } = await writtenCardAt(page);
  await recordCardOf(to, page);
  const request = { actor: signedIdentity, to: (await writtenCardAt(to)).identifier, text };
  await page.client.perform(writeTextMessage, request);
}

const unconfirmedNote = "The mailbox did not take this message, or did not answer.";

const dispatchCountAt = async ({ client }: Page) =>
  (await (await client.snapshot()).pageOf(dispatchesList, 0)).rows.length;

const undeliveredKindsAt = async ({ client }: Page) =>
  (await (await client.snapshot()).pageOf(dispatchesList, 0)).rows.flatMap(({ data }) =>
    data.undeliveredKind === undefined ? [] : [data.undeliveredKind],
  );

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

  it("takes the card out of the address once its own card is written while the lists are not read, says so over the page, and shows the conversation once they are read, with its card written once", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    location.hash = cardFragmentOf((await writtenCardAt(bob)).file);
    let areListsRead = true;
    const root = show(alice, origin, {
      snapshot: () => (areListsRead ? alice.client.snapshot() : Promise.reject(new Error("the list is not read"))),
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: async (action, request) => {
        const performed = await alice.client.perform(action, request);
        if (isSameAction(action, writeMessage)) areListsRead = false;
        return performed;
      },
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await expect.poll(() => buttonNamed(root, "Add to contacts")).toBeDefined();

    buttonNamed(root, "Add to contacts")?.click();
    await expect.poll(() => alertsOf(root)).toEqual(["the list is not read"]);
    expect(buttonNamed(root, "Add to contacts")).toBeUndefined();
    expect(location.hash).toBe("");
    await expect.poll(() => givenCardNamesIn(bob)).toEqual(["Alice"]);

    areListsRead = true;
    await expect
      .poll(() => [alertsOf(root), conversationHeadOf(root)[0], cardSendNotesIn(root)], readingRetryWaitOptions)
      .toEqual([[], "Bob", []]);
    expect(await givenCardNamesIn(bob)).toEqual(["Alice"]);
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
        const held = heldReading;
        if (held === undefined) return snapshot;
        heldReading = undefined;
        isHoldingReading = true;
        held.start.resolve();
        await held.end;
        isHoldingReading = false;
        return snapshot;
      },
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: async (action, request) => {
        const performed = await alice.client.perform(action, request);
        if (isSameAction(action, recordCard)) recordOfBob.resolve();
        return performed;
      },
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
    expect(sendNotesIn(root)).toEqual([]);
  });

  it("has a text that was written before it is shown sent to the contact, with nothing done on the page", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const request = {
      actor: (await writtenCardAt(alice)).signedIdentity,
      to: (await writtenCardAt(bob)).identifier,
    };
    await alice.client.perform(writeTextMessage, { ...request, text: "hi Bob" });
    const root = show(alice, origin);
    await pickContact(root, "Bob");

    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => [messagesOf(root), sendNotesIn(root)]).toEqual([[["mine", "hi Bob"]], []]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("shows a text whose mailbox is not reached as not taken or not answered, and has a Dispatch that follows the first made once asked to send it again, with no other text written", async () => {
    const { origin, stop } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    const root = show(alice, origin);
    await pickContact(root, "Bob");
    await expect.poll(() => givenCardNamesIn(bob)).toEqual(["Alice"]);
    await stop();

    await say(root, "hi Bob");
    await expect
      .poll(() => [messagesOf(root), sendNotesIn(root), messageFieldOf(root)?.value])
      .toEqual([[["mine", "hi Bob"]], [unconfirmedNote], ""]);
    expect(alertsOf(root)).toEqual([]);
    expect(await undeliveredKindsAt(alice)).toEqual(["later"]);

    buttonNamed(root, "Send again")?.click();
    await expect.poll(() => undeliveredKindsAt(alice)).toEqual(["later", "later"]);
    await expect.poll(() => [messagesOf(root), sendNotesIn(root)]).toEqual([[["mine", "hi Bob"]], [unconfirmedNote]]);
    expect(await textsAt(alice)).toEqual(["hi Bob"]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("has one Dispatch made of a text that it is asked twice to send again before the lists are read anew", async () => {
    const { origin, stop } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    let heldReadings: Promise<void> | undefined;
    let requestCountToSendAgain = 0;
    const root = show(alice, origin, {
      snapshot: async () => {
        await heldReadings;
        return alice.client.snapshot();
      },
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: async (action, request) => {
        const performed = await alice.client.perform(action, request);
        if (isSameAction(action, sendMessageAgain)) requestCountToSendAgain += 1;
        return performed;
      },
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await pickContact(root, "Bob");
    await expect.poll(() => givenCardNamesIn(bob)).toEqual(["Alice"]);
    await stop();
    await say(root, "hi Bob");
    await expect.poll(() => sendNotesIn(root)).toEqual([unconfirmedNote]);
    const release = Promise.withResolvers<void>();
    heldReadings = release.promise;
    const dispatchCountBefore = await dispatchCountAt(alice);

    buttonNamed(root, "Send again")?.click();
    await expect.poll(() => [requestCountToSendAgain, buttonNamed(root, "Send again")?.disabled]).toEqual([1, false]);
    buttonNamed(root, "Send again")?.click();
    await expect.poll(() => requestCountToSendAgain).toBe(2);
    await expect.poll(() => undeliveredKindsAt(alice)).toEqual(["later", "later"]);
    expect(await dispatchCountAt(alice)).toBe(dispatchCountBefore + 1);

    release.resolve();
    await expect.poll(() => sendNotesIn(root)).toEqual([unconfirmedNote]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("empties the field once a text is written while the lists are not read yet, and shows the text once they are", async () => {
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
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await pickContact(root, "Bob");
    const release = Promise.withResolvers<void>();
    heldReadings = release.promise;

    await say(root, "hi Bob");
    await expect
      .poll(() => [messageFieldOf(root)?.value, messageFieldOf(root)?.closest("fieldset")?.disabled])
      .toEqual(["", false]);
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    expect(messagesOf(root)).toEqual([]);

    release.resolve();
    await expect.poll(() => messagesOf(root)).toEqual([["mine", "hi Bob"]]);
    expect(alertsOf(root)).toEqual([]);
  });

  it("empties the field of a text that is written while the lists are not read, says so over the page and not at the form, and shows the text once they are read, written once", async () => {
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
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await pickContact(root, "Bob");
    areListsRead = false;

    await say(root, "hi Bob");
    await expect.poll(() => [messageFieldOf(root)?.value, alertsOf(root)]).toEqual(["", ["the list is not read"]]);
    expect(readShownFormAlert(root)).toBeUndefined();
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);

    areListsRead = true;
    await expect
      .poll(() => [messagesOf(root), sendNotesIn(root), alertsOf(root)], readingRetryWaitOptions)
      .toEqual([[["mine", "hi Bob"]], [], []]);
    expect(await textsAt(alice)).toEqual(["hi Bob"]);
    expect(await textsAt(bob)).toEqual(["hi Bob"]);
  });

  it("goes on showing what the store comes to hold after a reading failed, with nothing done on the page", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
    await addContact(bob, alice);
    await addContact(alice, bob);
    let isNextReadingFailing = false;
    const root = show(alice, origin, {
      snapshot: () => {
        if (!isNextReadingFailing) return alice.client.snapshot();
        isNextReadingFailing = false;
        return Promise.reject(new Error("the list is not read"));
      },
      readHeadOtherThan: (name) => alice.client.readHeadOtherThan(name),
      perform: (action, request) => alice.client.perform(action, request),
      bundleFileOf: (card) => alice.client.bundleFileOf(card),
      readBlob: (link) => alice.client.readBlob(link),
    });
    await pickContact(root, "Bob");
    await expect.poll(() => cardSendNotesIn(root)).toEqual([]);

    isNextReadingFailing = true;
    await sayText(bob, alice, "hi Alice");
    await expect.poll(() => alertsOf(root)).toEqual(["the list is not read"]);
    await expect
      .poll(() => [messagesOf(root), alertsOf(root)], readingRetryWaitOptions)
      .toEqual([[["theirs", "hi Alice"]], []]);

    await sayText(bob, alice, "still there?");
    await expect
      .poll(() => messagesOf(root))
      .toEqual([
        ["theirs", "hi Alice"],
        ["theirs", "still there?"],
      ]);
  });
});

describe("the page of a chat with two contacts", () => {
  async function showWithContacts(
    origin: string,
    names: readonly [string, string],
    sourceOver: (client: Client) => Source = (client) => client,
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
      perform: (action, request) => {
        if (!isSameAction(action, writeTextMessage) || !isWritingHeld) return client.perform(action, request);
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
    // why: the page reads what a request links to before it asks for the action, which is held from then on.
    await writingRequest.promise;

    contactNamed(root, "Carol")?.click();
    await expect.poll(() => conversationHeadOf(root)[0]).toBe("Carol");
    expect(messageFieldOf(root)?.value).toBe("");
    expect(messageFieldOf(root)?.closest("fieldset")?.disabled).toBe(false);
    isWritingHeld = false;
    heldWriting.reject(new Error("the store is not written"));
    await say(root, "hi Carol");
    await expect.poll(() => textsAt(carol)).toEqual(["hi Carol"]);
    await expect.poll(() => messageFieldOf(root)?.value).toBe("");
    expect(alertsOf(root)).toEqual([]);

    contactNamed(root, "Bob")?.click();
    await expect.poll(() => alertsOf(root)).toEqual(["the store is not written"]);
    expect(messageFieldOf(root)?.value).toBe("hi Bob");
    expect(messagesOf(root)).toEqual([]);

    sendOfShownFormIn(root)?.click();
    await expect.poll(() => textsAt(bob)).toEqual(["hi Bob"]);
    await expect.poll(() => [messageFieldOf(root)?.value, alertsOf(root)]).toEqual(["", []]);
  });

  it("shows the identifier of each of two that have one name, beside the name and over the conversation", async () => {
    const { origin } = await startTestCarrier();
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
  it("lists the one whose card it recorded under Others by the name on the card, and under Contacts once a card of its own is written to them, which is sent with nothing done on the page", async () => {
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
    await expect.poll(() => givenCardNamesIn(bob)).toEqual(["Alice"]);
    await expect.poll(() => cardSendNotesIn(root)).toEqual([]);
  });

  it("writes each text to one who gave it a card with no card of its own given, and lists them under Contacts from the first text on", async () => {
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
  it("lists the one who wrote under Others by their identifier, and shows there what they wrote with no field to write back", async () => {
    const { origin } = await startTestCarrier();
    const [alice, bob] = [startChatPage(), startChatPage()];
    await makeCardAtCarrier(bob.client, origin, "Bob");
    await makeCardAtCarrier(alice.client, origin, "Alice");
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
