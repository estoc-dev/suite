import type { signatureSchema } from "@estoc/identity";
import { DataObject, encodeObject, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { cardSchema, contacts, makeCard, recordCard } from "../src/index.ts";
import { readHeldObject } from "./correspondents.ts";
import {
  cardOf,
  contactsIn,
  hostOver,
  mailboxNamed,
  newQueryable,
  ownIdentity,
  queryableHolding,
  receive,
  recordSecretKey,
  signatures,
} from "./fixtures.ts";

const [alice, carol] = [ownIdentity(1), ownIdentity(2)];
const [home, work, carolHome] = [mailboxNamed("home"), mailboxNamed("work"), mailboxNamed("carol")];
const [homeCard, workCard, carolCard] = [
  cardOf("Alice", home),
  cardOf("Alice at work", work),
  cardOf("Carol", carolHome),
];

const signedBy = (object: TaggedObject, author = alice) => signatures.sign(object, author.secretKey.signer);

const record = (card: DataObject<typeof signatureSchema>, queryable: Queryable, at?: number) =>
  hostOver(queryable, at).perform(recordCard, encodeObject(recordCard.requestSchema, { card }));

describe("the contacts of a store", () => {
  const identity = alice.identity.link;

  it("list the signer, the name and the mailbox of a card that another store made and this one recorded", async () => {
    const [aliceQueryable, bobQueryable] = [await queryableHolding(home), newQueryable()];
    await recordSecretKey(aliceQueryable.store, alice);
    const request = encodeObject(makeCard.requestSchema, {
      actor: alice.identity.object,
      name: "Alice",
      mailbox: home,
    });
    const { result } = await hostOver(aliceQueryable).perform(makeCard, request);
    const card = new DataObject(await readHeldObject(aliceQueryable, result.data.card.link), signatures.schema);
    await receive(card, bobQueryable);
    await record(card, bobQueryable);
    expect(await contactsIn(bobQueryable)).toEqual([
      { identity, card: card.link, name: "Alice", mailbox: home.link, at: 1_000 },
    ]);
  });

  it("list no card that the store holds and did not record", async () => {
    expect(await contactsIn(await queryableHolding(await signedBy(homeCard)))).toEqual([]);
  });

  it("list a row of each card recorded of one identity", async () => {
    const [atHome, atWork] = [await signedBy(homeCard), await signedBy(workCard)];
    const queryable = await queryableHolding(atHome, atWork);
    await record(atHome.object, queryable);
    await record(atWork.object, queryable);
    expect(await contactsIn(queryable)).toEqual([
      { identity, card: atHome.link, name: "Alice", mailbox: home.link, at: 0 },
      { identity, card: atWork.link, name: "Alice at work", mailbox: work.link, at: 0 },
    ]);
  });

  it("give the contacts recorded of an identity, asked by it", async () => {
    const [ofAlice, ofCarol] = [await signedBy(homeCard), await signedBy(carolCard, carol)];
    const queryable = await queryableHolding(ofAlice, ofCarol);
    await record(ofAlice.object, queryable);
    await record(ofCarol.object, queryable);
    const rows = contacts.rowsWhere("identity", carol.identity.link);
    expect(await contactsIn(queryable, rows)).toEqual([
      { identity: carol.identity.link, card: ofCarol.link, name: "Carol", mailbox: carolHome.link, at: 0 },
    ]);
  });

  it("list no recorded Signature over an object that is not a Card", async () => {
    const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });
    const signature = await signedBy(note);
    const queryable = await queryableHolding(signature);
    await record(signature.object, queryable);
    expect(await contactsIn(queryable)).toEqual([]);
  });

  it("list no recorded Signature over a Card that does not verify", async () => {
    const overWorkCard = await signedBy(workCard);
    const retargetedSignature = encodeObject(signatures.schema, {
      identity: alice.identity.object,
      object: homeCard,
      signature: overWorkCard.signature,
    });
    const queryable = await queryableHolding(retargetedSignature);
    await record(retargetedSignature, queryable);
    expect(await contactsIn(queryable)).toEqual([]);
  });

  it("list no card whose Card links under mailbox to what is not a Mailbox, beside one that links to a Mailbox", async () => {
    const misfit = encodeObjectLinkingAnywhere(cardSchema, { name: "Alice", mailbox: alice.identity.object, at: 0 });
    const [misfitCard, card] = [await signedBy(misfit), await signedBy(homeCard)];
    const queryable = newQueryable();
    await receive(misfitCard, queryable);
    await receive(card, queryable);
    await record(misfitCard.object, queryable);
    await record(card.object, queryable);
    expect(await contactsIn(queryable)).toEqual([
      { identity, card: card.link, name: "Alice", mailbox: home.link, at: 0 },
    ]);
  });
});
