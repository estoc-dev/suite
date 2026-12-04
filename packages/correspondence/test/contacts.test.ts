import type { SignatureData } from "@estoc/identity";
import { type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { perform, type Store, writtenObjectsOf } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { contacts, makeCard, recordCard } from "../src/index.ts";
import {
  cardOf,
  contactsIn,
  type Held,
  heldWith,
  mailboxNamed,
  newStore,
  publish,
  receive,
  recordSecretKey,
  secretKey,
  signatures,
  storeHolding,
  tasksOver,
} from "./fixtures.ts";

const [aliceKey, laptop, carolKey] = [secretKey(1), secretKey(2), secretKey(3)];
const alice = await publish(aliceKey.signer, { agents: [laptop.signer.key], at: 0 });
const carol = await publish(carolKey.signer, { at: 0 });
const [home, work, carolHome] = [mailboxNamed("home"), mailboxNamed("work"), mailboxNamed("carol")];
const [homeCard, workCard, carolCard] = [
  cardOf("Alice", home),
  cardOf("Alice at work", work),
  cardOf("Carol", carolHome),
];

const signedBy = async (card: Held, by = aliceKey, signedIdentity = alice) =>
  heldWith(await signatures.sign(card, by.signer, signedIdentity), card);

const record = (card: Link<EncodedObject<SignatureData>>, store: Store) =>
  perform(tasksOver(store), recordCard, { card: new LinkValue(card) });

describe("the contacts of a store", () => {
  const { identifier } = alice.identity;

  it("list the signer, the name and the mailbox of a card that another store made and this one recorded", async () => {
    const [aliceStore, bobStore] = [await storeHolding(alice, home), newStore()];
    await recordSecretKey(aliceStore, aliceKey);
    const request = { actor: new LinkValue(alice.link), name: "Alice", mailbox: new LinkValue(home.link) };
    const card = (await perform(tasksOver(aliceStore), makeCard, request)).result.data.card.link;
    await receive({ link: card, blobs: [...(await aliceStore.closure(card)).values()] }, bobStore);
    await record(card, bobStore);
    expect(await contactsIn(bobStore)).toEqual([{ identifier, name: "Alice", mailbox: home.link }]);
  });

  it("list no card that the store holds and did not record", async () => {
    expect(await contactsIn(await storeHolding(await signedBy(homeCard)))).toEqual([]);
  });

  it("list a row of each card recorded of one identifier", async () => {
    const [atHome, atWork] = [await signedBy(homeCard), await signedBy(workCard)];
    const store = await storeHolding(atHome, atWork);
    await record(atHome.link, store);
    await record(atWork.link, store);
    expect(await contactsIn(store)).toEqual([
      { identifier, name: "Alice", mailbox: home.link },
      { identifier, name: "Alice at work", mailbox: work.link },
    ]);
  });

  it("give the contacts recorded of an identifier, asked by it", async () => {
    const [ofAlice, ofCarol] = [await signedBy(homeCard), await signedBy(carolCard, carolKey, carol)];
    const store = await storeHolding(ofAlice, ofCarol);
    await record(ofAlice.link, store);
    await record(ofCarol.link, store);
    const rows = contacts.rowsWhere("identifier", new LinkValue(carol.identity.identifier));
    expect(await contactsIn(store, rows)).toEqual([
      { identifier: carol.identity.identifier, name: "Carol", mailbox: carolHome.link },
    ]);
  });

  it("list no recorded Signature over an object that is not a Card", async () => {
    const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });
    const signature = await signatures.sign(note, aliceKey.signer, alice);
    const store = await storeHolding(
      heldWith(signature, { link: note.link, blobs: [note.bytes, ...note.schema.blobs] }),
    );
    await record(signature.link, store);
    expect(await contactsIn(store)).toEqual([]);
  });

  it("list no recorded Signature over a Card that does not verify", async () => {
    const overWorkCard = await signatures.sign(workCard, aliceKey.signer, alice);
    const retargeted = encodeObject(signatures.schema, {
      signedIdentity: new LinkValue(alice.link),
      object: new LinkValue(homeCard.link as Link<never>),
      signature: overWorkCard.signature,
    });
    const store = await storeHolding(
      { link: retargeted.link, blobs: [...overWorkCard.blobs, retargeted.bytes] },
      homeCard,
    );
    await record(retargeted.link, store);
    expect(await contactsIn(store)).toEqual([]);
  });

  describe("of an identity that takes out the key that signed a card", () => {
    const withoutLaptop = publish(aliceKey.signer, { prior: alice, at: 500 });

    it("list the card that came before that identity version", async () => {
      const [store, card, laterAlice] = [newStore(), await signedBy(homeCard, laptop), await withoutLaptop];
      await receive(card, store, 1_000);
      await record(card.link, store);
      await receive(laterAlice, store, 2_000);
      expect(await contactsIn(store)).toEqual([{ identifier, name: "Alice", mailbox: home.link }]);
    });

    it("list no card that came after that identity version", async () => {
      const [store, card, laterAlice] = [newStore(), await signedBy(homeCard, laptop), await withoutLaptop];
      await receive(laterAlice, store, 1_000);
      await receive(card, store, 2_000);
      await record(card.link, store);
      expect(await contactsIn(store)).toEqual([]);
    });
  });

  it("lose a card when a crisis of its identity comes that cuts it", async () => {
    const [store, card] = [newStore(), await signedBy(homeCard)];
    await receive(card, store, 1_000);
    await record(card.link, store);
    const crisis = await publish(aliceKey.signer, { prior: alice, isCrisis: true, at: 500 });
    await store.commit({ roots: [crisis.link], blobs: crisis.blobs });
    await store.commit(writtenObjectsOf([crisis.link], 2_000));
    expect(await contactsIn(store)).toEqual([]);
  });
});
