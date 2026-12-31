import { Client, Runtime, receiveBundleFile } from "@estoc/app";
import { fetchMailboxOffer, type MailboxTerms, openInbox } from "@estoc/carrier";
import { portChannel } from "@estoc/channel";
import { makeCard, recordCard, sendMessageAgain, writeMessage } from "@estoc/correspondence";
import { ed25519, signatureSchema, type signedIdentitySchema } from "@estoc/identity";
import { createIdentity } from "@estoc/keyring";
import { type BlobAt, DataObject, type Link } from "@estoc/object";
import { FunctionTable } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { startCarrier, terms } from "../../carrier/test/fixtures.ts";
import {
  chatApp,
  chatMessagesList,
  contactsList,
  dispatchesList,
  givenCardsList,
  writtenCardsList,
} from "../src/app.ts";
import { writeTextMessage } from "../src/index.ts";

// why: the terms that a carrier of the fixtures offers take no message as long as a signed text with the
// identity version it carries.
const offeredTerms: MailboxTerms = { ...terms, quotaBytes: 1 << 20, messageLimitBytes: 1 << 16 };

function pageOfChat(): Client {
  const queryable = new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(chatApp.functions),
  );
  const { port1, port2 } = new MessageChannel();
  const runtime = new Runtime(queryable, chatApp);
  const served = runtime.serve(portChannel(port2));
  const channel = portChannel(port1);
  const controller = new AbortController();
  const triggerRun = runtime.runTriggers(controller.signal);
  onTestFinished(async () => {
    channel.close();
    controller.abort();
    await Promise.all([served, triggerRun]);
  });
  return new Client(channel);
}

type Actor = BlobAt<DataObject<typeof signedIdentitySchema>>;
type Card = BlobAt<DataObject<typeof signatureSchema>>;

async function makeCardAt(origin: string, page: Client, name: string): Promise<void> {
  const created = (await page.perform(createIdentity, { scheme: ed25519.name })).result;
  const fetched = (await page.perform(fetchMailboxOffer, { origin })).result;
  const offer = await fetched.readLinkedBlob(fetched.data.mailboxOffer.link);
  const opened = (await page.perform(openInbox, { offer })).result;
  await page.perform(makeCard, {
    actor: await created.readLinkedBlob(created.data.signedIdentity.link),
    name,
    mailbox: await opened.readLinkedBlob(opened.data.mailbox.link),
  });
}

async function writtenCardAt(page: Client): Promise<{ actor: Actor; identifier: Link<unknown>; card: Card }> {
  const { rows } = await (await page.snapshot()).pageOf(writtenCardsList, 0);
  const [writtenCard, ...others] = rows;
  assert.exists(writtenCard);
  expect(others).toEqual([]);
  const { signedIdentity, identifier, card } = writtenCard.data;
  return {
    actor: await writtenCard.readLinkedBlob(signedIdentity.link),
    identifier: identifier.link,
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

async function sayText(page: Client, actor: Actor, to: Link<unknown>, text: string): Promise<void> {
  await page.perform(writeTextMessage, { actor, to: await page.readBlob(to), text });
}

const chatMessagesAt = async (page: Client) =>
  (await (await page.snapshot()).pageOf(chatMessagesList, 0)).rows.map(({ data }) => [
    data.from.link,
    data.to.link,
    data.text,
  ]);

const givenCardsAt = async (page: Client) =>
  (await (await page.snapshot()).pageOf(givenCardsList, 0)).rows.map(({ data }) => [
    data.from.link,
    data.to.link,
    data.card.link,
    data.name,
  ]);

const dispatchOutcomesAt = async (page: Client) =>
  (await (await page.snapshot()).pageOf(dispatchesList, 0)).rows.map(({ data }) => [
    data.outbound !== undefined,
    data.undeliveredKind,
  ]);

describe("a client of the chat app", () => {
  it("lists Contacts, Written Cards, Given Cards, Chat Messages and Recorded Dispatches, and the actions by which a page opens a mailbox, records and gives cards, writes a text and sends a message again", async () => {
    const page = pageOfChat();
    expect((await page.lists()).map(({ name }) => name)).toEqual([
      "Contacts",
      "Written Cards",
      "Given Cards",
      "Chat Messages",
      "Recorded Dispatches",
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
        sendMessageAgain,
      ].map(({ requestSchema }) => requestSchema.link),
    );
  });
});

describe("two pages of the chat app that each opened a mailbox at one carrier and recorded the card file of the other", () => {
  it("each read in Written Cards the identity to write as and the card to hand over, and in Chat Messages the texts that the two wrote to each other, which the triggers of the app delivered and received", async () => {
    const { origin } = await startCarrier({ offeredTerms });
    const [alicePage, bobPage] = [pageOfChat(), pageOfChat()];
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
    const [a, b] = [alice.identifier, bob.identifier];
    expect([aliceAtBob.identifier.link, bobAtAlice.identifier.link]).toEqual([a, b]);

    await sayText(alicePage, alice.actor, bobAtAlice.identifier.link, "hi Bob");
    await expect.poll(() => chatMessagesAt(bobPage)).toEqual([[a, b, "hi Bob"]]);
    await sayText(bobPage, bob.actor, aliceAtBob.identifier.link, "hi Alice");
    const texts = [
      [a, b, "hi Bob"],
      [b, a, "hi Alice"],
    ];
    await expect.poll(() => chatMessagesAt(alicePage)).toEqual(texts);
    await expect.poll(() => chatMessagesAt(bobPage)).toEqual(texts);
    await expect.poll(() => dispatchOutcomesAt(alicePage)).toEqual([[true, undefined]]);
    await expect.poll(() => dispatchOutcomesAt(bobPage)).toEqual([[true, undefined]]);
  });
});

describe("two pages of the chat app that each opened a mailbox at one carrier, of which one recorded the card file of the other", () => {
  it("each read in Given Cards the card that the one gave the other in a message, and in Chat Messages the texts that the two then wrote to each other", async () => {
    const { origin } = await startCarrier({ offeredTerms });
    const [alicePage, bobPage] = [pageOfChat(), pageOfChat()];
    await makeCardAt(origin, alicePage, "Alice");
    await makeCardAt(origin, bobPage, "Bob");
    const [alice, bob] = [await writtenCardAt(alicePage), await writtenCardAt(bobPage)];
    const aliceAtBob = await recordCardInFile(
      await alicePage.bundleFileOf(await alicePage.readObject(alice.card.link)),
      bobPage,
    );
    const [a, b] = [alice.identifier, bob.identifier];

    await bobPage.perform(writeMessage, {
      actor: bob.actor,
      to: await bobPage.readBlob(aliceAtBob.identifier.link),
      body: bob.card,
    });
    await expect.poll(() => givenCardsAt(bobPage)).toEqual([[b, a, bob.card.link, "Bob"]]);
    await expect.poll(() => givenCardsAt(alicePage)).toEqual([[b, a, bob.card.link, "Bob"]]);
    expect((await (await alicePage.snapshot()).pageOf(contactsList, 0)).rows).toEqual([]);

    await sayText(alicePage, alice.actor, b, "hi Bob");
    await expect.poll(() => chatMessagesAt(bobPage)).toEqual([[a, b, "hi Bob"]]);
    await sayText(bobPage, bob.actor, aliceAtBob.identifier.link, "hi Alice");
    await expect
      .poll(() => chatMessagesAt(alicePage))
      .toEqual([
        [a, b, "hi Bob"],
        [b, a, "hi Alice"],
      ]);
  });
});
