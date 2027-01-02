import { Client, Runtime, receiveBundleFile } from "@estoc/app";
import { fetchMailboxOffer, type MailboxTerms, openInbox } from "@estoc/carrier";
import { portChannel } from "@estoc/channel";
import { cardSchema, messageSchema, recordCard } from "@estoc/correspondence";
import { ed25519, type identitySchema, signatureSchema } from "@estoc/identity";
import { createIdentity, signObjectSchema } from "@estoc/keyring";
import { deliverBundleSchema } from "@estoc/mailbox";
import { type BlobAt, DataObject, encodeObject, type TaggedObject } from "@estoc/object";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { startCarrier, terms } from "../../carrier/test/fixtures.ts";
import {
  chatApp,
  chatMessagesList,
  contactsList,
  givenCardsList,
  messageDeliveriesList,
  signedObjectsList,
  writtenCardsList,
} from "../src/app.ts";
import { textSchema } from "../src/index.ts";

// why: the terms that a carrier of the fixtures offers take no message as long as a signed text.
const offeredTerms: MailboxTerms = { ...terms, quotaBytes: 1 << 20, messageLimitBytes: 1 << 16 };

async function pageOfChat(): Promise<Client> {
  const queryable = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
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
type SignatureBlob = BlobAt<DataObject<typeof signatureSchema>>;

async function sign(page: Client, identity: IdentityBlob, object: TaggedObject): Promise<SignatureBlob> {
  const request = encodeObject(signObjectSchema, { identity, object });
  await page.writeRoot(request);
  const { rows } = await (await page.snapshot()).pageOf(signedObjectsList, 0);
  const signedObject = rows.find(({ data }) => data.request.link === request.link);
  assert.exists(signedObject);
  return signedObject.readLinkedBlob(signedObject.data.signature.link);
}

async function makeCardAt(origin: string, page: Client, name: string): Promise<void> {
  const createdIdentity = (await page.perform(createIdentity, { scheme: ed25519.name })).result;
  const fetchedOffer = (await page.perform(fetchMailboxOffer, { origin })).result;
  const offer = await fetchedOffer.readLinkedBlob(fetchedOffer.data.mailboxOffer.link);
  const openedInbox = (await page.perform(openInbox, { offer })).result;
  const mailbox = await openedInbox.readLinkedBlob(openedInbox.data.mailbox.link);
  const identity = await createdIdentity.readLinkedBlob(createdIdentity.data.identity.link);
  await sign(page, identity, encodeObject(cardSchema, { name, mailbox, at: Date.now() }));
}

async function writtenCardAt(page: Client): Promise<{ identity: IdentityBlob; card: SignatureBlob }> {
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

async function writeMessage(page: Client, from: IdentityBlob, to: IdentityBlob["link"], body: BlobAt<TaggedObject>) {
  return sign(page, from, encodeObject(messageSchema, { to: await page.readBlob(to), body, at: Date.now() }));
}

async function sayText(page: Client, from: IdentityBlob, to: IdentityBlob["link"], text: string): Promise<void> {
  await deliver(await writeMessage(page, from, to, encodeObject(textSchema, { text })), page);
}

const deliveriesAt = async (page: Client) => (await (await page.snapshot()).pageOf(messageDeliveriesList, 0)).rows;

async function deliver({ link }: SignatureBlob, page: Client): Promise<void> {
  const delivery = (await deliveriesAt(page)).find(({ data }) => data.message.link === link);
  assert.exists(delivery);
  const { message, mailbox, outcome } = delivery.data;
  await page.writeRoot(
    encodeObject(deliverBundleSchema, {
      bundle: await page.readBlob(message.link),
      mailbox: await page.readBlob(mailbox.link),
      ...(outcome !== undefined && { after: await page.readBlob(outcome.link) }),
    }),
  );
}

const outcomesAt = async (page: Client) =>
  (await deliveriesAt(page)).map(({ data }) => [data.message.link, data.outcome !== undefined, data.isAccepted]);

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

describe("a client of the chat app", () => {
  it("lists Contacts, Written Cards, Given Cards, Chat Messages, Message Deliveries and Signed Objects, and the actions by which a page opens a mailbox and records a card", async () => {
    const page = await pageOfChat();
    expect((await page.lists()).map(({ name }) => name)).toEqual([
      "Contacts",
      "Written Cards",
      "Given Cards",
      "Chat Messages",
      "Message Deliveries",
      "Signed Objects",
    ]);
    expect((await page.actions()).map(({ requestSchema }) => requestSchema.link)).toEqual(
      [createIdentity, fetchMailboxOffer, openInbox, receiveBundleFile, recordCard].map(
        ({ requestSchema }) => requestSchema.link,
      ),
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
    await expect.poll(() => chatMessagesAt(bobPage)).toEqual([[a, b, "hi Bob"]]);
    await sayText(bobPage, bob.identity, aliceAtBob.identity.link, "hi Alice");
    await expect
      .poll(() => chatMessagesAt(alicePage))
      .toEqual([
        [a, b, "hi Bob"],
        [b, a, "hi Alice"],
      ]);
    expect(await chatMessagesAt(bobPage)).toEqual([
      [a, b, "hi Bob"],
      [b, a, "hi Alice"],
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

    const message = await writeMessage(bobPage, bob.identity, aliceAtBob.identity.link, bob.card);
    expect(await givenCardsAt(bobPage)).toEqual([[b, a, bob.card.link, "Bob"]]);
    expect(await outcomesAt(bobPage)).toEqual([[message.link, false, undefined]]);
    await deliver(message, bobPage);
    expect(await outcomesAt(bobPage)).toEqual([[message.link, true, true]]);
    await expect.poll(() => givenCardsAt(alicePage)).toEqual([[b, a, bob.card.link, "Bob"]]);
    expect((await (await alicePage.snapshot()).pageOf(contactsList, 0)).rows).toEqual([]);

    await sayText(alicePage, alice.identity, b, "hi Bob");
    await expect.poll(() => chatMessagesAt(bobPage)).toEqual([[a, b, "hi Bob"]]);
    await sayText(bobPage, bob.identity, aliceAtBob.identity.link, "hi Alice");
    await expect
      .poll(() => chatMessagesAt(alicePage))
      .toEqual([
        [a, b, "hi Bob"],
        [b, a, "hi Alice"],
      ]);
  });
});
