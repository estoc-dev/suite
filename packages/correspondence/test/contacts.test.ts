import type { SignatureData } from "@estoc/identity";
import { type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { perform, type Store, writtenObjectsOf } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { cardSchema, contacts, makeCard, recordCard } from "../src/index.ts";
import {
  cardOf,
  contactOf,
  contactsIn,
  type HeldObject,
  type HeldSignature,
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

const signedBy = async (card: HeldObject, by = aliceKey, signedIdentity = alice): Promise<HeldSignature> =>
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
    expect(await contactsIn(bobStore)).toEqual([{ identifier, card, name: "Alice", mailbox: home.link, at: 1_000 }]);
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
      { identifier, card: atHome.link, name: "Alice", mailbox: home.link, at: 0 },
      { identifier, card: atWork.link, name: "Alice at work", mailbox: work.link, at: 0 },
    ]);
  });

  it("list a row of each card where two keys of one identity signed the same Card, each found by its link", async () => {
    const [byRoot, byLaptop] = [await signedBy(homeCard), await signedBy(homeCard, laptop)];
    const store = await storeHolding(byRoot, byLaptop);
    await record(byRoot.link, store);
    await record(byLaptop.link, store);
    expect(await contactsIn(store)).toHaveLength(2);
    for (const { link } of [byRoot, byLaptop])
      expect(await contactsIn(store, contacts.rowsWhere("card", new LinkValue(link)))).toEqual([
        { identifier, card: link, name: "Alice", mailbox: home.link, at: 0 },
      ]);
  });

  it("give the contacts recorded of an identifier, asked by it", async () => {
    const [ofAlice, ofCarol] = [await signedBy(homeCard), await signedBy(carolCard, carolKey, carol)];
    const store = await storeHolding(ofAlice, ofCarol);
    await record(ofAlice.link, store);
    await record(ofCarol.link, store);
    const rows = contacts.rowsWhere("identifier", new LinkValue(carol.identity.identifier));
    expect(await contactsIn(store, rows)).toEqual([
      { identifier: carol.identity.identifier, card: ofCarol.link, name: "Carol", mailbox: carolHome.link, at: 0 },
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

  it("list no card whose Card links under mailbox to what is not a Mailbox, beside one that links to a Mailbox", async () => {
    const misfit = encodeObject(cardSchema, {
      name: "Alice",
      mailbox: new LinkValue(alice.link as Link<never>),
      at: 0,
    });
    const [misfitCard, card] = [
      await signedBy({ link: misfit.link, blobs: [misfit.bytes, ...misfit.schema.blobs] }),
      await signedBy(homeCard),
    ];
    const store = newStore();
    await receive(misfitCard, store);
    await receive(card, store);
    await record(misfitCard.link, store);
    await record(card.link, store);
    expect(await contactsIn(store)).toEqual([
      { identifier, card: card.link, name: "Alice", mailbox: home.link, at: 0 },
    ]);
  });

  describe("of an identity that takes out the key that signed a card", () => {
    const withoutLaptop = publish(aliceKey.signer, { prior: alice, at: 500 });
    const bundlesOf = [
      ["as the root of a bundle", (card: HeldSignature): HeldObject => card],
      ["in the closure of the root of a bundle", contactOf],
    ] as const;

    it.each(bundlesOf)("list the card that came %s before that identity version", async (_, bundleOf) => {
      const [store, card, laterAlice] = [newStore(), await signedBy(homeCard, laptop), await withoutLaptop];
      await receive(bundleOf(card), store, 1_000);
      await record(card.link, store);
      await receive(laterAlice, store, 2_000);
      expect(await contactsIn(store)).toEqual([
        { identifier, card: card.link, name: "Alice", mailbox: home.link, at: 0 },
      ]);
    });

    it.each(bundlesOf)("list no card that came %s after that identity version", async (_, bundleOf) => {
      const [store, card, laterAlice] = [newStore(), await signedBy(homeCard, laptop), await withoutLaptop];
      await receive(laterAlice, store, 1_000);
      await receive(bundleOf(card), store, 2_000);
      await record(card.link, store);
      expect(await contactsIn(store)).toEqual([]);
    });

    it("list the card that another key signed, and not the one of that key that came after", async () => {
      const [byRoot, byLaptop] = [await signedBy(homeCard), await signedBy(homeCard, laptop)];
      const store = newStore();
      await receive(byRoot, store, 1_000);
      await record(byRoot.link, store);
      await receive(await withoutLaptop, store, 2_000);
      await receive(byLaptop, store, 3_000);
      await record(byLaptop.link, store);
      expect(await contactsIn(store)).toEqual([
        { identifier, card: byRoot.link, name: "Alice", mailbox: home.link, at: 0 },
      ]);
      expect(await contactsIn(store, contacts.rowsWhere("card", new LinkValue(byLaptop.link)))).toEqual([]);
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
