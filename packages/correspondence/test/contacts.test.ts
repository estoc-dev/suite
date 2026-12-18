import type { SignatureData } from "@estoc/identity";
import { type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { perform } from "@estoc/task";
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
  newQueryable,
  publish,
  queryableHolding,
  receive,
  recordSecretKey,
  secretKey,
  signatures,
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

const record = (card: Link<DataObject<SignatureData>>, queryable: Queryable) =>
  perform(tasksOver(queryable), recordCard, { card: new LinkValue(card) });

describe("the contacts of a store", () => {
  const { identifier } = alice.identity;

  it("list the signer, the name and the mailbox of a card that another store made and this one recorded", async () => {
    const [aliceQueryable, bobQueryable] = [await queryableHolding(alice, home), newQueryable()];
    await recordSecretKey(aliceQueryable.store, aliceKey);
    const request = { actor: new LinkValue(alice.link), name: "Alice", mailbox: new LinkValue(home.link) };
    const card = (await perform(tasksOver(aliceQueryable), makeCard, request)).result.data.card.link;
    await receive({ link: card, blobs: [...(await aliceQueryable.store.closure(card)).blobs.values()] }, bobQueryable);
    await record(card, bobQueryable);
    expect(await contactsIn(bobQueryable)).toEqual([
      { identifier, card, name: "Alice", mailbox: home.link, at: 1_000 },
    ]);
  });

  it("list no card that the store holds and did not record", async () => {
    expect(await contactsIn(await queryableHolding(await signedBy(homeCard)))).toEqual([]);
  });

  it("list a row of each card recorded of one identifier", async () => {
    const [atHome, atWork] = [await signedBy(homeCard), await signedBy(workCard)];
    const queryable = await queryableHolding(atHome, atWork);
    await record(atHome.link, queryable);
    await record(atWork.link, queryable);
    expect(await contactsIn(queryable)).toEqual([
      { identifier, card: atHome.link, name: "Alice", mailbox: home.link, at: 0 },
      { identifier, card: atWork.link, name: "Alice at work", mailbox: work.link, at: 0 },
    ]);
  });

  it("list a row of each card where two keys of one identity signed the same Card, each found by its link", async () => {
    const [byRoot, byLaptop] = [await signedBy(homeCard), await signedBy(homeCard, laptop)];
    const queryable = await queryableHolding(byRoot, byLaptop);
    await record(byRoot.link, queryable);
    await record(byLaptop.link, queryable);
    expect(await contactsIn(queryable)).toHaveLength(2);
    for (const { link } of [byRoot, byLaptop])
      expect(await contactsIn(queryable, contacts.rowsWhere("card", new LinkValue(link)))).toEqual([
        { identifier, card: link, name: "Alice", mailbox: home.link, at: 0 },
      ]);
  });

  it("give the contacts recorded of an identifier, asked by it", async () => {
    const [ofAlice, ofCarol] = [await signedBy(homeCard), await signedBy(carolCard, carolKey, carol)];
    const queryable = await queryableHolding(ofAlice, ofCarol);
    await record(ofAlice.link, queryable);
    await record(ofCarol.link, queryable);
    const rows = contacts.rowsWhere("identifier", new LinkValue(carol.identity.identifier));
    expect(await contactsIn(queryable, rows)).toEqual([
      { identifier: carol.identity.identifier, card: ofCarol.link, name: "Carol", mailbox: carolHome.link, at: 0 },
    ]);
  });

  it("list no recorded Signature over an object that is not a Card", async () => {
    const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });
    const signature = await signatures.sign(note, aliceKey.signer, alice);
    const queryable = await queryableHolding(
      heldWith(signature, { link: note.link, blobs: [note, ...note.schema.blobs] }),
    );
    await record(signature.link, queryable);
    expect(await contactsIn(queryable)).toEqual([]);
  });

  it("list no recorded Signature over a Card that does not verify", async () => {
    const overWorkCard = await signatures.sign(workCard, aliceKey.signer, alice);
    const retargeted = encodeObject(signatures.schema, {
      signedIdentity: new LinkValue(alice.link),
      key: new LinkValue(overWorkCard.key.link),
      object: new LinkValue(homeCard.link),
      signature: overWorkCard.signature,
    });
    const queryable = await queryableHolding(
      { link: retargeted.link, blobs: [...overWorkCard.blobs, retargeted] },
      homeCard,
    );
    await record(retargeted.link, queryable);
    expect(await contactsIn(queryable)).toEqual([]);
  });

  it("list no card whose Card links under mailbox to what is not a Mailbox, beside one that links to a Mailbox", async () => {
    const misfit = encodeObject(cardSchema, {
      name: "Alice",
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: a card written elsewhere can link under mailbox to an object of another schema.
      mailbox: new LinkValue(alice.link as Link<never>),
      at: 0,
    });
    const [misfitCard, card] = [
      await signedBy({ link: misfit.link, blobs: [misfit, ...misfit.schema.blobs] }),
      await signedBy(homeCard),
    ];
    const queryable = newQueryable();
    await receive(misfitCard, queryable);
    await receive(card, queryable);
    await record(misfitCard.link, queryable);
    await record(card.link, queryable);
    expect(await contactsIn(queryable)).toEqual([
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
      const [queryable, card, laterAlice] = [newQueryable(), await signedBy(homeCard, laptop), await withoutLaptop];
      await receive(bundleOf(card), queryable, 1_000);
      await record(card.link, queryable);
      await receive(laterAlice, queryable, 2_000);
      expect(await contactsIn(queryable)).toEqual([
        { identifier, card: card.link, name: "Alice", mailbox: home.link, at: 0 },
      ]);
    });

    it.each(bundlesOf)("list no card that came %s after that identity version", async (_, bundleOf) => {
      const [queryable, card, laterAlice] = [newQueryable(), await signedBy(homeCard, laptop), await withoutLaptop];
      await receive(laterAlice, queryable, 1_000);
      await receive(bundleOf(card), queryable, 2_000);
      await record(card.link, queryable);
      expect(await contactsIn(queryable)).toEqual([]);
    });

    it("list the card that another key signed, and not the one of that key that came after", async () => {
      const [byRoot, byLaptop] = [await signedBy(homeCard), await signedBy(homeCard, laptop)];
      const queryable = newQueryable();
      await receive(byRoot, queryable, 1_000);
      await record(byRoot.link, queryable);
      await receive(await withoutLaptop, queryable, 2_000);
      await receive(byLaptop, queryable, 3_000);
      await record(byLaptop.link, queryable);
      expect(await contactsIn(queryable)).toEqual([
        { identifier, card: byRoot.link, name: "Alice", mailbox: home.link, at: 0 },
      ]);
      expect(await contactsIn(queryable, contacts.rowsWhere("card", new LinkValue(byLaptop.link)))).toEqual([]);
    });
  });
});
