import { Client, Runtime, receiveBundleFile } from "@estoc/app";
import { fetchMailboxOffer, type MailboxTerms, openInbox } from "@estoc/carrier";
import { portChannel } from "@estoc/channel";
import { makeCard, recordCard, sendMessage, writeMessage } from "@estoc/correspondence";
import { ed25519, type identitySchema, signatureSchema } from "@estoc/identity";
import { createIdentity } from "@estoc/keyring";
import { type BlobAt, DataObject } from "@estoc/object";
import { FunctionTable } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { startCarrier, terms } from "../../carrier/test/fixtures.ts";
import { chatApp, chatMessagesList, contactsList, givenCardsList, writtenCardsList } from "../src/app.ts";
import { writeTextMessage } from "../src/index.ts";

// why: the terms that a carrier of the fixtures offers take no message as long as a signed text.
const offeredTerms: MailboxTerms = { ...terms, quotaBytes: 1 << 20, messageLimitBytes: 1 << 16 };

async function pageOfChat(): Promise<Client> {
  const queryable = new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(chatApp.functions),
  );
  const { port1, port2 } = new MessageChannel();
  const runtime = await Runtime.open(queryable, chatApp);
  const servingRun = runtime.serve(portChannel(port2));
  const channel = portChannel(port1);
  const controller = new AbortController();
  const triggerRun = runtime.runTriggers(controller.signal);
  onTestFinished(async () => {
    channel.close();
    controller.abort();
    await Promise.all([servingRun, triggerRun]);
  });
  return new Client(channel);
}

type IdentityBlob = BlobAt<DataObject<typeof identitySchema>>;
type Card = BlobAt<DataObject<typeof signatureSchema>>;

async function makeCardAt(origin: string, page: Client, name: string): Promise<void> {
  const createdIdentity = (await page.perform(createIdentity, { scheme: ed25519.name })).result;
  const fetchedOffer = (await page.perform(fetchMailboxOffer, { origin })).result;
  const offer = await fetchedOffer.readLinkedBlob(fetchedOffer.data.mailboxOffer.link);
  const openedInbox = (await page.perform(openInbox, { offer })).result;
  await page.perform(makeCard, {
    actor: await createdIdentity.readLinkedBlob(createdIdentity.data.identity.link),
    name,
    mailbox: await openedInbox.readLinkedBlob(openedInbox.data.mailbox.link),
  });
}

async function writtenCardAt(page: Client): Promise<{ identity: IdentityBlob; card: Card }> {
  const { rows } = await (await page.snapshot()).pageOf(writtenCardsList, 0);
  const [writtenCard, ...others] = rows;
  assert.exists(writtenCard);
  expect(others).toEqual([]);
  const { identity, card } = writtenCard.data;
  return {
    identity: await writtenCard.readLinkedBlob(identity.link),
    card: await writtenCard.readLinkedBlob(card.link),
  };
}

async function recordCardInFile(file: Uint8Array, page: Client) {
  const { result } = await page.perform(receiveBundleFile, { file });
  const card = new DataObject(await result.readLinkedObject(result.data.root.link), signatureSchema);
  await page.perform(recordCard, { card });
  const { rows } = await (await page.snapshot()).pageOf(contactsList, 0);
  const [contact, ...others] = rows;
  assert.exists(contact);
  expect(others).toEqual([]);
  return contact.data;
}

async function sayText(page: Client, actor: IdentityBlob, to: IdentityBlob["link"], text: string): Promise<void> {
  const { result } = await page.perform(writeTextMessage, { actor, to: await page.readBlob(to), text });
  await page.perform(sendMessage, { message: await result.readLinkedBlob(result.data.message.link) });
}

const chatMessagesAt = async (page: Client) =>
  (await (await page.snapshot()).pageOf(chatMessagesList, 0)).rows.map(({ data }) => [
    data.from.link,
    data.to.link,
    data.text,
    data.outboundBundle !== undefined,
  ]);

const givenCardsAt = async (page: Client) =>
  (await (await page.snapshot()).pageOf(givenCardsList, 0)).rows.map(({ data }) => [
    data.from.link,
    data.to.link,
    data.card.link,
    data.name,
    data.outboundBundle !== undefined,
  ]);

describe("a client of the chat app", () => {
  it("lists Contacts, Written Cards, Given Cards and Chat Messages, and the actions by which a page opens a mailbox, records and gives cards and writes and sends a text", async () => {
    const page = await pageOfChat();
    expect((await page.lists()).map(({ name }) => name)).toEqual([
      "Contacts",
      "Written Cards",
      "Given Cards",
      "Chat Messages",
    ]);
    expect((await page.actions()).map(({ requestSchema }) => requestSchema.link)).toEqual(
      [
        createIdentity,
        fetchMailboxOffer,
        openInbox,
        makeCard,
        receiveBundleFile,
        recordCard,
        writeMessage,
        writeTextMessage,
        sendMessage,
      ].map(({ requestSchema }) => requestSchema.link),
    );
  });
});

describe("two pages of the chat app that each opened a mailbox at one carrier and recorded the card file of the other", () => {
  it("each read in Written Cards the identity to write as and the card to hand over, and in Chat Messages the texts that the two wrote and sent to each other, which the trigger of the app received", async () => {
    const { origin } = await startCarrier({ offeredTerms });
    const [alicePage, bobPage] = [await pageOfChat(), await pageOfChat()];
    await makeCardAt(origin, alicePage, "Alice");
    await makeCardAt(origin, bobPage, "Bob");
    const [alice, bob] = [await writtenCardAt(alicePage), await writtenCardAt(bobPage)];
    const aliceAtBob = await recordCardInFile(
      await alicePage.bundleFileOf(await alicePage.readObject(alice.card.link)),
      bobPage,
    );
    const bobAtAlice = await recordCardInFile(
      await bobPage.bundleFileOf(await bobPage.readObject(bob.card.link)),
      alicePage,
    );
    expect([aliceAtBob.name, bobAtAlice.name]).toEqual(["Alice", "Bob"]);
    const [a, b] = [alice.identity.link, bob.identity.link];
    expect([aliceAtBob.identity.link, bobAtAlice.identity.link]).toEqual([a, b]);

    await sayText(alicePage, alice.identity, bobAtAlice.identity.link, "hi Bob");
    await expect.poll(() => chatMessagesAt(bobPage)).toEqual([[a, b, "hi Bob", false]]);
    await sayText(bobPage, bob.identity, aliceAtBob.identity.link, "hi Alice");
    await expect
      .poll(() => chatMessagesAt(alicePage))
      .toEqual([
        [a, b, "hi Bob", true],
        [b, a, "hi Alice", false],
      ]);
    expect(await chatMessagesAt(bobPage)).toEqual([
      [a, b, "hi Bob", false],
      [b, a, "hi Alice", true],
    ]);
  });
});

describe("two pages of the chat app that each opened a mailbox at one carrier, of which one recorded the card file of the other", () => {
  it("each read in Given Cards the card that the one gave the other in a message, and in Chat Messages the texts that the two then wrote and sent to each other", async () => {
    const { origin } = await startCarrier({ offeredTerms });
    const [alicePage, bobPage] = [await pageOfChat(), await pageOfChat()];
    await makeCardAt(origin, alicePage, "Alice");
    await makeCardAt(origin, bobPage, "Bob");
    const [alice, bob] = [await writtenCardAt(alicePage), await writtenCardAt(bobPage)];
    const aliceAtBob = await recordCardInFile(
      await alicePage.bundleFileOf(await alicePage.readObject(alice.card.link)),
      bobPage,
    );
    const [a, b] = [alice.identity.link, bob.identity.link];

    const { result } = await bobPage.perform(writeMessage, {
      actor: bob.identity,
      to: await bobPage.readBlob(aliceAtBob.identity.link),
      body: bob.card,
    });
    expect(await givenCardsAt(bobPage)).toEqual([[b, a, bob.card.link, "Bob", false]]);
    await bobPage.perform(sendMessage, {
      message: await result.readLinkedBlob(result.data.message.link),
    });
    expect(await givenCardsAt(bobPage)).toEqual([[b, a, bob.card.link, "Bob", true]]);
    await expect.poll(() => givenCardsAt(alicePage)).toEqual([[b, a, bob.card.link, "Bob", false]]);
    expect((await (await alicePage.snapshot()).pageOf(contactsList, 0)).rows).toEqual([]);

    await sayText(alicePage, alice.identity, b, "hi Bob");
    await expect.poll(() => chatMessagesAt(bobPage)).toEqual([[a, b, "hi Bob", false]]);
    await sayText(bobPage, bob.identity, aliceAtBob.identity.link, "hi Alice");
    await expect
      .poll(() => chatMessagesAt(alicePage))
      .toEqual([
        [a, b, "hi Bob", true],
        [b, a, "hi Alice", false],
      ]);
  });
});
