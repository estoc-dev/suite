import type { SignedIdentityData } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import { blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { perform, ReceiveBundleTask, type Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { type CardData, cardSchema, contacts, makeCard, recordCard } from "../src/index.ts";
import {
  contactsIn,
  mailboxNamed,
  newStore,
  publish,
  signedIdentities,
  signer,
  storeHolding,
  tasksOver,
} from "./fixtures.ts";

const alice = await publish(signer(1), { at: 0 });
const laterAlice = await publish(signer(1), { prior: alice, at: 500 });
const carol = await publish(signer(3), { at: 0 });
const [home, work, carolHome] = [mailboxNamed("home"), mailboxNamed("work"), mailboxNamed("carol")];

async function cardMadeIn(
  store: Store,
  signedIdentity: Link<EncodedObject<SignedIdentityData>>,
  mailbox: Link<EncodedObject<MailboxData>>,
) {
  const request = { signedIdentity: new LinkValue(signedIdentity), mailbox: new LinkValue(mailbox) };
  const { result } = await perform(tasksOver(store), makeCard, request);
  return result.data.card.link;
}

async function handOver(card: Link<unknown>, from: Store, to: Store): Promise<void> {
  const closure = await from.closure(card);
  await tasksOver(to).run(new ReceiveBundleTask({ link: card as Link<never>, blobs: () => closure.values() }));
}

const record = (card: Link<EncodedObject<CardData>>, store: Store) =>
  perform(tasksOver(store), recordCard, { card: new LinkValue(card) });

describe("the contacts of a store", () => {
  it("list the identifier and the mailbox of a card that another store made and this one recorded", async () => {
    const [aliceStore, bobStore] = [await storeHolding(alice, home), newStore()];
    const card = await cardMadeIn(aliceStore, alice.link, home.link);
    await handOver(card, aliceStore, bobStore);
    await record(card, bobStore);
    expect(await contactsIn(bobStore)).toEqual([{ identifier: alice.identity.identifier, mailbox: home.link }]);
  });

  it("list no card that the store holds and did not record", async () => {
    const store = await storeHolding(alice, home);
    await cardMadeIn(store, alice.link, home.link);
    expect(await contactsIn(store)).toEqual([]);
  });

  it("list one identifier for the cards of two versions of an identity, with the mailbox of each", async () => {
    const store = await storeHolding(laterAlice, home, work);
    await record(await cardMadeIn(store, alice.link, home.link), store);
    await record(await cardMadeIn(store, laterAlice.link, work.link), store);
    const { identifier } = alice.identity;
    expect(await contactsIn(store)).toEqual([home.link, work.link].sort().map((mailbox) => ({ identifier, mailbox })));
  });

  it("give the mailboxes recorded for an identifier, asked by it", async () => {
    const store = await storeHolding(alice, carol, home, carolHome);
    await record(await cardMadeIn(store, alice.link, home.link), store);
    await record(await cardMadeIn(store, carol.link, carolHome.link), store);
    const { identifier } = carol.identity;
    const ofCarol = contacts.rowsWhere("identifier", new LinkValue(identifier));
    expect(await contactsIn(store, ofCarol)).toEqual([{ identifier, mailbox: carolHome.link }]);
  });

  it("list no card whose Signed Identity its root did not sign", async () => {
    const forged = encodeObject(signedIdentities.schema, {
      identity: new LinkValue(alice.identity.link),
      signature: new Uint8Array(64),
    });
    const card = encodeObject(cardSchema, {
      signedIdentity: new LinkValue(forged.link),
      mailbox: new LinkValue(home.link),
    });
    const store = await storeHolding(alice, home, { link: card.link, blobs: [...blobsOf(card), forged.bytes] });
    await record(card.link, store);
    expect(await contactsIn(store)).toEqual([]);
  });
});
