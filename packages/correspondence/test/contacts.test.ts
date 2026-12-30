import type { Signature, signatureSchema } from "@estoc/identity";
import { MailboxKey, send } from "@estoc/mailbox";
import { DataObject, encodeObject, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { MemoryNetwork } from "../../mailbox/test/memory-network.ts";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { cardSchema, contacts, makeCard, recordCard } from "../src/index.ts";
import { readHeldObject } from "./correspondents.ts";
import {
  cardOf,
  contactOf,
  contactsIn,
  type HeldObject,
  hostOver,
  mailboxNamed,
  newQueryable,
  publish,
  queryableHolding,
  receive,
  recordSecretKey,
  secretKey,
  signatures,
} from "./fixtures.ts";

const [aliceKey, laptop, carolKey] = [secretKey(1), secretKey(2), secretKey(3)];
const alice = await publish(aliceKey.signer, { agents: [laptop.signer.publicKey], at: 0 });
const carol = await publish(carolKey.signer, { at: 0 });
const [home, work, carolHome] = [mailboxNamed("home"), mailboxNamed("work"), mailboxNamed("carol")];
const [homeCard, workCard, carolCard] = [
  cardOf("Alice", home),
  cardOf("Alice at work", work),
  cardOf("Carol", carolHome),
];

const signedBy = (card: TaggedObject, by = aliceKey, signedIdentity = alice) =>
  signatures.sign(card, by.signer, signedIdentity);

const record = (card: DataObject<typeof signatureSchema>, queryable: Queryable, at?: number) =>
  hostOver(queryable, at).perform(recordCard, encodeObject(recordCard.requestSchema, { card }));

describe("the contacts of a store", () => {
  const { identifier } = alice.identity;

  it("list the signer, the name and the mailbox of a card that another store made and this one recorded", async () => {
    const [aliceQueryable, bobQueryable] = [await queryableHolding(alice, home), newQueryable()];
    await recordSecretKey(aliceQueryable.store, aliceKey);
    const request = encodeObject(makeCard.requestSchema, {
      actor: alice.object,
      name: "Alice",
      mailbox: home,
    });
    const written = (await hostOver(aliceQueryable).perform(makeCard, request)).result.data.card;
    const card = new DataObject(await readHeldObject(aliceQueryable, written.link), signatures.schema);
    await receive(card, bobQueryable);
    await record(card, bobQueryable);
    expect(await contactsIn(bobQueryable)).toEqual([
      { identifier, card: card.link, name: "Alice", mailbox: home.link, at: 1_000 },
    ]);
  });

  it("list no card that the store holds and did not record", async () => {
    expect(await contactsIn(await queryableHolding(await signedBy(homeCard)))).toEqual([]);
  });

  it("list a row of each card recorded of one identifier", async () => {
    const [atHome, atWork] = [await signedBy(homeCard), await signedBy(workCard)];
    const queryable = await queryableHolding(atHome, atWork);
    await record(atHome.object, queryable);
    await record(atWork.object, queryable);
    expect(await contactsIn(queryable)).toEqual([
      { identifier, card: atHome.link, name: "Alice", mailbox: home.link, at: 0 },
      { identifier, card: atWork.link, name: "Alice at work", mailbox: work.link, at: 0 },
    ]);
  });

  it("list a row of each card where two keys of one identity signed the same Card, each found by its link", async () => {
    const [byRoot, byLaptop] = [await signedBy(homeCard), await signedBy(homeCard, laptop)];
    const queryable = await queryableHolding(byRoot, byLaptop);
    await record(byRoot.object, queryable);
    await record(byLaptop.object, queryable);
    expect(await contactsIn(queryable)).toHaveLength(2);
    for (const { link } of [byRoot, byLaptop])
      expect(await contactsIn(queryable, contacts.rowsWhere("card", link))).toEqual([
        { identifier, card: link, name: "Alice", mailbox: home.link, at: 0 },
      ]);
  });

  it("give the contacts recorded of an identifier, asked by it", async () => {
    const [ofAlice, ofCarol] = [await signedBy(homeCard), await signedBy(carolCard, carolKey, carol)];
    const queryable = await queryableHolding(ofAlice, ofCarol);
    await record(ofAlice.object, queryable);
    await record(ofCarol.object, queryable);
    const rows = contacts.rowsWhere("identifier", carol.identity.identifier);
    expect(await contactsIn(queryable, rows)).toEqual([
      { identifier: carol.identity.identifier, card: ofCarol.link, name: "Carol", mailbox: carolHome.link, at: 0 },
    ]);
  });

  it("list no recorded Signature over an object that is not a Card", async () => {
    const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });
    const signature = await signatures.sign(note, aliceKey.signer, alice);
    const queryable = await queryableHolding(signature);
    await record(signature.object, queryable);
    expect(await contactsIn(queryable)).toEqual([]);
  });

  it("list no recorded Signature over a Card that does not verify", async () => {
    const overWorkCard = await signatures.sign(workCard, aliceKey.signer, alice);
    const retargeted = encodeObject(signatures.schema, {
      signedIdentity: alice.object,
      object: homeCard,
      signature: overWorkCard.signature,
    });
    const queryable = await queryableHolding(retargeted);
    await record(retargeted, queryable);
    expect(await contactsIn(queryable)).toEqual([]);
  });

  it("list no card whose Card links under mailbox to what is not a Mailbox, beside one that links to a Mailbox", async () => {
    const misfit = encodeObjectLinkingAnywhere(cardSchema, { name: "Alice", mailbox: alice.object, at: 0 });
    const [misfitCard, card] = [await signedBy(misfit), await signedBy(homeCard)];
    const queryable = newQueryable();
    await receive(misfitCard, queryable);
    await receive(card, queryable);
    await record(misfitCard.object, queryable);
    await record(card.object, queryable);
    expect(await contactsIn(queryable)).toEqual([
      { identifier, card: card.link, name: "Alice", mailbox: home.link, at: 0 },
    ]);
  });

  describe("of an identity that takes out the key that signed a card", () => {
    const withoutLaptop = publish(aliceKey.signer, { prior: alice, at: 500 });
    const bundlesOf = [
      ["as the root of a bundle", (card: Signature): HeldObject => card],
      ["in the closure of the root of a bundle", contactOf],
    ] as const;

    it.each(bundlesOf)("list the card that came %s before that identity version", async (_, bundleOf) => {
      const [queryable, card, laterAlice] = [newQueryable(), await signedBy(homeCard, laptop), await withoutLaptop];
      await receive(bundleOf(card), queryable, 1_000);
      await record(card.object, queryable, 1_000);
      await receive(laterAlice, queryable, 2_000);
      expect(await contactsIn(queryable)).toEqual([
        { identifier, card: card.link, name: "Alice", mailbox: home.link, at: 0 },
      ]);
    });

    it.each(bundlesOf)("list no card that came %s after that identity version", async (_, bundleOf) => {
      const [queryable, card, laterAlice] = [newQueryable(), await signedBy(homeCard, laptop), await withoutLaptop];
      await receive(laterAlice, queryable, 1_000);
      await receive(bundleOf(card), queryable, 2_000);
      await record(card.object, queryable, 2_000);
      expect(await contactsIn(queryable)).toEqual([]);
    });

    it("list the card that the store first held when it was recorded, before that identity version", async () => {
      const [queryable, card, laterAlice] = [newQueryable(), await signedBy(homeCard, laptop), await withoutLaptop];
      await record(card.object, queryable, 1_000);
      await receive(laterAlice, queryable, 2_000);
      expect(await contactsIn(queryable)).toEqual([
        { identifier, card: card.link, name: "Alice", mailbox: home.link, at: 0 },
      ]);
    });

    it("list no card that the store first held when it was recorded, after that identity version", async () => {
      const [queryable, card, laterAlice] = [newQueryable(), await signedBy(homeCard, laptop), await withoutLaptop];
      await receive(laterAlice, queryable, 1_000);
      await record(card.object, queryable, 2_000);
      expect(await contactsIn(queryable)).toEqual([]);
    });

    it("list no card recorded after that identity version came with what the store sent, nor once the version is received after the card", async () => {
      const [queryable, card, laterAlice] = [newQueryable(), await signedBy(homeCard, laptop), await withoutLaptop];
      const network = new MemoryNetwork();
      const mailbox = network.queue().mailbox((await MailboxKey.generate()).publicKey);
      await hostOver(queryable, 1_000).perform(
        send.boundTo({ transports: [network.transport] }),
        encodeObject(send.requestSchema, { root: laterAlice.object, mailbox }),
      );
      await record(card.object, queryable, 2_000);
      expect(await contactsIn(queryable)).toEqual([]);
      await receive(laterAlice, queryable, 3_000);
      expect(await contactsIn(queryable)).toEqual([]);
    });

    it("list the card that another key signed, and not the one of that key that came after", async () => {
      const [byRoot, byLaptop] = [await signedBy(homeCard), await signedBy(homeCard, laptop)];
      const queryable = newQueryable();
      await receive(byRoot, queryable, 1_000);
      await record(byRoot.object, queryable, 1_000);
      await receive(await withoutLaptop, queryable, 2_000);
      await receive(byLaptop, queryable, 3_000);
      await record(byLaptop.object, queryable, 3_000);
      expect(await contactsIn(queryable)).toEqual([
        { identifier, card: byRoot.link, name: "Alice", mailbox: home.link, at: 0 },
      ]);
      expect(await contactsIn(queryable, contacts.rowsWhere("card", byLaptop.link))).toEqual([]);
    });
  });
});
