import { type Client, receiveBundleFile } from "@estoc/app";
import { fetchMailboxOffer, openInbox } from "@estoc/carrier";
import { messageSchema, recordCard } from "@estoc/correspondence";
import { createIdentity } from "@estoc/keyring";
import { deliverBundleSchema } from "@estoc/mailbox";
import { type BlobAt, encodeObject, type TaggedObject } from "@estoc/object";
import { assert, describe, expect, it } from "vitest";
import { startCarrier } from "../../carrier/test/fixtures.ts";
import { chatMessagesList, contactsList, givenCardsList, messageDeliveriesList } from "../src/app.ts";
import { textSchema } from "../src/index.ts";
import {
  type IdentityBlob,
  makeCardAt,
  offeredTerms,
  pageOfChat,
  recordCardInFile,
  type SignatureBlob,
  sign,
  writtenCardAt,
} from "./pages.ts";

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
