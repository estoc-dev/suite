import { Client, Runtime, receiveBundleFile } from "@estoc/app";
import { portChannel } from "@estoc/channel";
import { makeCard, recordCard } from "@estoc/correspondence";
import { ed25519, type SignatureData, type SignedIdentityData } from "@estoc/identity";
import { createIdentity } from "@estoc/keyring";
import { send } from "@estoc/mailbox";
import {
  acceptAccountOffer,
  accountOfferSchema,
  fetchService,
  type MailboxTerms,
  mailboxOfferSchema,
  openInbox,
} from "@estoc/mailbox-service";
import { type EncodedObject, encodeObject, LinkValue } from "@estoc/object";
import { FunctionTable, SqliteBackend, Store } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { serviceRoot, startService, terms } from "../../mailbox-service/test/fixtures.ts";
import { chatApp, chatMessagesList, contactsList } from "../src/app.ts";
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
  const store = new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(chatApp.functions));
  const { port1, port2 } = new MessageChannel();
  onTestFinished(() => port1.close());
  const runtime = new Runtime(store, chatApp);
  void runtime.serve(portChannel(port2));
  const controller = new AbortController();
  const triggerRun = runtime.runTriggers(controller.signal);
  onTestFinished(async () => {
    controller.abort();
    await triggerRun;
  });
  return new Client(portChannel(port1));
}

type Actor = LinkValue<EncodedObject<SignedIdentityData>>;
type Card = LinkValue<EncodedObject<SignatureData>>;

async function makeCardAt(origin: string, page: Client, name: string): Promise<{ actor: Actor; card: Card }> {
  const actor = (await page.perform(createIdentity, { scheme: ed25519.name })).result.data.signedIdentity;
  await page.perform(fetchService, { origin });
  await page.perform(acceptAccountOffer, { actor, offer: accountOffer });
  const { mailbox } = (await page.perform(openInbox, { actor, offer: mailboxOffer })).result.data;
  const { card } = (await page.perform(makeCard, { actor, name, mailbox })).result.data;
  return { actor, card };
}

async function recordCardInFile(file: Uint8Array, page: Client) {
  const { result } = await page.perform(receiveBundleFile, { file });
  await page.perform(recordCard, { card: result.data.root });
  const { rows } = await page.rowsOf(contactsList, 0);
  const [contact, ...others] = rows;
  assert.exists(contact);
  expect(others).toEqual([]);
  return contact.data;
}

async function sayText(page: Client, actor: Actor, card: Card, text: string): Promise<void> {
  const { message, mailbox } = (await page.perform(writeTextMessage, { actor, card, text })).result.data;
  await page.perform(send, { root: message, mailbox });
}

const chatMessagesAt = async (page: Client) =>
  (await page.rowsOf(chatMessagesList, 0)).rows.map(({ data }) => [
    data.from.link,
    data.to.link,
    data.text,
    data.isFromContact,
  ]);

describe("a client of the chat app", () => {
  it("lists Contacts and Chat Messages, and the actions by which a page opens a mailbox, exchanges cards and writes and sends a text", async () => {
    const page = pageOfChat();
    expect((await page.lists()).map(({ data }) => data.name)).toEqual(["Contacts", "Chat Messages"]);
    expect((await page.actions()).map(({ data }) => data.request.link)).toEqual(
      [
        createIdentity,
        fetchService,
        acceptAccountOffer,
        openInbox,
        makeCard,
        receiveBundleFile,
        recordCard,
        writeTextMessage,
        send,
      ].map(({ requestSchema }) => requestSchema.link),
    );
  });
});

describe("two pages of the chat app that each opened a mailbox at one service and recorded the card file of the other", () => {
  it("each read in Chat Messages the texts that the two wrote and sent to each other, which the trigger of the app received", async () => {
    const { origin } = await startService({ offeredTerms });
    const [alicePage, bobPage] = [pageOfChat(), pageOfChat()];
    const [alice, bob] = [await makeCardAt(origin, alicePage, "Alice"), await makeCardAt(origin, bobPage, "Bob")];
    const aliceAtBob = await recordCardInFile(await alicePage.bundleFileOf(alice.card.link), bobPage);
    const bobAtAlice = await recordCardInFile(await bobPage.bundleFileOf(bob.card.link), alicePage);
    expect([aliceAtBob.name, bobAtAlice.name]).toEqual(["Alice", "Bob"]);
    const [a, b] = [aliceAtBob.identifier.link, bobAtAlice.identifier.link];

    await sayText(alicePage, alice.actor, bobAtAlice.card, "hi Bob");
    await expect.poll(() => chatMessagesAt(bobPage), { timeout: 5000 }).toEqual([[a, b, "hi Bob", true]]);
    await sayText(bobPage, bob.actor, aliceAtBob.card, "hi Alice");
    await expect
      .poll(() => chatMessagesAt(alicePage), { timeout: 5000 })
      .toEqual([
        [a, b, "hi Bob", false],
        [b, a, "hi Alice", true],
      ]);
    expect(await chatMessagesAt(bobPage)).toEqual([
      [a, b, "hi Bob", true],
      [b, a, "hi Alice", false],
    ]);
  });
});
