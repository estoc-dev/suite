import { Client, Runtime, receiveBundleFile } from "@estoc/app";
import { portChannel } from "@estoc/channel";
import { makeCard, recordCard, sendMessage, writeMessage } from "@estoc/correspondence";
import { ed25519, type SignatureData, type SignedIdentityData } from "@estoc/identity";
import { createIdentity } from "@estoc/keyring";
import {
  acceptAccountOffer,
  accountOfferSchema,
  fetchService,
  type MailboxTerms,
  mailboxOfferSchema,
  openInbox,
} from "@estoc/mailbox-service";
import { type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { FunctionTable } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { serviceRoot, startService, terms } from "../../mailbox-service/test/fixtures.ts";
import { chatApp, chatMessagesList, contactsList, givenCardsList, writtenCardsList } from "../src/app.ts";
import { writeTextMessage } from "../src/index.ts";

// why: the terms that the fixtures of the service offer take no message as long as a signed text with the
// identity version it carries.
const offeredTerms: MailboxTerms = { ...terms, quotaBytes: 1 << 20, messageLimitBytes: 1 << 16 };

const accountOffer = new LinkValue(
  encodeObject(accountOfferSchema, { identity: new LinkValue(serviceRoot.link) }).link,
);
const mailboxOffer = new LinkValue(
  encodeObject(mailboxOfferSchema, { identity: new LinkValue(serviceRoot.link), ...offeredTerms }).link,
);

function pageOfChat(): Client {
  const queryable = new TableQueryable(
    new Store(new BlobsBackend(nodeDatabase())),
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

type Actor = LinkValue<DataObject<SignedIdentityData>>;
type Card = LinkValue<DataObject<SignatureData>>;

async function makeCardAt(origin: string, page: Client, name: string): Promise<void> {
  const actor = (await page.perform(createIdentity, { scheme: ed25519.name })).result.data.signedIdentity;
  await page.perform(fetchService, { origin });
  await page.perform(acceptAccountOffer, { actor, offer: accountOffer });
  const { mailbox } = (await page.perform(openInbox, { actor, offer: mailboxOffer })).result.data;
  await page.perform(makeCard, { actor, name, mailbox });
}

async function writtenCardAt(page: Client): Promise<{ actor: Actor; identifier: Link<unknown>; card: Card }> {
  const { rows } = await page.rowsOf(writtenCardsList, 0);
  const [writtenCard, ...others] = rows;
  assert.exists(writtenCard);
  expect(others).toEqual([]);
  const { signedIdentity, identifier, card } = writtenCard.data;
  return { actor: signedIdentity, identifier: identifier.link, card };
}

async function recordCardInFile(file: Uint8Array, page: Client) {
  const { result } = await page.perform(receiveBundleFile, { file });
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: `recordCard` reads the root as a card of `signatureSchema`, and refuses one of another schema.
  await page.perform(recordCard, { card: result.data.root as LinkValue<DataObject<SignatureData>> });
  const { rows } = await page.rowsOf(contactsList, 0);
  const [contact, ...others] = rows;
  assert.exists(contact);
  expect(others).toEqual([]);
  return contact.data;
}

async function sayText(page: Client, actor: Actor, to: LinkValue<unknown>, text: string): Promise<void> {
  const { message } = (await page.perform(writeTextMessage, { actor, to, text })).result.data;
  await page.perform(sendMessage, { message });
}

const chatMessagesAt = async (page: Client) =>
  (await page.rowsOf(chatMessagesList, 0)).rows.map(({ data }) => [
    data.from.link,
    data.to.link,
    data.text,
    data.outboundBundle !== undefined,
  ]);

const givenCardsAt = async (page: Client) =>
  (await page.rowsOf(givenCardsList, 0)).rows.map(({ data }) => [
    data.from.link,
    data.to.link,
    data.card.link,
    data.name,
    data.outboundBundle !== undefined,
  ]);

describe("a client of the chat app", () => {
  it("lists Contacts, Written Cards, Given Cards and Chat Messages, and the actions by which a page opens a mailbox, records and gives cards and writes and sends a text", async () => {
    const page = pageOfChat();
    expect((await page.lists()).map(({ name }) => name)).toEqual([
      "Contacts",
      "Written Cards",
      "Given Cards",
      "Chat Messages",
    ]);
    expect((await page.actions()).map(({ request }) => request.link)).toEqual(
      [
        createIdentity,
        fetchService,
        acceptAccountOffer,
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

describe("two pages of the chat app that each opened a mailbox at one service and recorded the card file of the other", () => {
  it("each read in Written Cards the identity to write as and the card to hand over, and in Chat Messages the texts that the two wrote and sent to each other, which the trigger of the app received", async () => {
    const { origin } = await startService({ offeredTerms });
    const [alicePage, bobPage] = [pageOfChat(), pageOfChat()];
    await makeCardAt(origin, alicePage, "Alice");
    await makeCardAt(origin, bobPage, "Bob");
    const [alice, bob] = [await writtenCardAt(alicePage), await writtenCardAt(bobPage)];
    const aliceAtBob = await recordCardInFile(await alicePage.bundleFileOf(alice.card.link), bobPage);
    const bobAtAlice = await recordCardInFile(await bobPage.bundleFileOf(bob.card.link), alicePage);
    expect([aliceAtBob.name, bobAtAlice.name]).toEqual(["Alice", "Bob"]);
    const [a, b] = [alice.identifier, bob.identifier];
    expect([aliceAtBob.identifier.link, bobAtAlice.identifier.link]).toEqual([a, b]);

    await sayText(alicePage, alice.actor, bobAtAlice.identifier, "hi Bob");
    await expect.poll(() => chatMessagesAt(bobPage)).toEqual([[a, b, "hi Bob", false]]);
    await sayText(bobPage, bob.actor, aliceAtBob.identifier, "hi Alice");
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

describe("two pages of the chat app that each opened a mailbox at one service, of which one recorded the card file of the other", () => {
  it("each read in Given Cards the card that the one gave the other in a message, and in Chat Messages the texts that the two then wrote and sent to each other", async () => {
    const { origin } = await startService({ offeredTerms });
    const [alicePage, bobPage] = [pageOfChat(), pageOfChat()];
    await makeCardAt(origin, alicePage, "Alice");
    await makeCardAt(origin, bobPage, "Bob");
    const [alice, bob] = [await writtenCardAt(alicePage), await writtenCardAt(bobPage)];
    const aliceAtBob = await recordCardInFile(await alicePage.bundleFileOf(alice.card.link), bobPage);
    const [a, b] = [alice.identifier, bob.identifier];

    const given = await bobPage.perform(writeMessage, { actor: bob.actor, to: aliceAtBob.identifier, body: bob.card });
    expect(await givenCardsAt(bobPage)).toEqual([[b, a, bob.card.link, "Bob", false]]);
    await bobPage.perform(sendMessage, given.result.data);
    expect(await givenCardsAt(bobPage)).toEqual([[b, a, bob.card.link, "Bob", true]]);
    await expect.poll(() => givenCardsAt(alicePage)).toEqual([[b, a, bob.card.link, "Bob", false]]);
    expect((await alicePage.rowsOf(contactsList, 0)).rows).toEqual([]);

    await sayText(alicePage, alice.actor, new LinkValue(b), "hi Bob");
    await expect.poll(() => chatMessagesAt(bobPage)).toEqual([[a, b, "hi Bob", false]]);
    await sayText(bobPage, bob.actor, aliceAtBob.identifier, "hi Alice");
    await expect
      .poll(() => chatMessagesAt(alicePage))
      .toEqual([
        [a, b, "hi Bob", true],
        [b, a, "hi Alice", false],
      ]);
  });
});
