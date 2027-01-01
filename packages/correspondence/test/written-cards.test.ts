import type { Link } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { describe, expect, it } from "vitest";
import { requestToSign, signAt } from "../../keyring/test/signing.ts";
import { writtenCards } from "../src/index.ts";
import { Correspondents, recordCardOf, say } from "./correspondents.ts";
import {
  cardOf,
  contactsIn,
  hostOver,
  mailboxNamed,
  ownIdentity,
  queryableHolding,
  recordSecretKey,
  writtenCardsIn,
} from "./fixtures.ts";

const alice = ownIdentity(1);
const [home, work] = [mailboxNamed("home"), mailboxNamed("work")];

async function aliceQueryable(): Promise<Queryable> {
  const queryable = await queryableHolding(home, work);
  await recordSecretKey(queryable.store, alice);
  return queryable;
}

const makeCardIn = async (queryable: Queryable, name: string, mailbox = home): Promise<Link<unknown>> =>
  (await signAt(hostOver(queryable), queryable, alice.identity, cardOf(name, mailbox, 1_000))).link;

describe("the written cards of a store", () => {
  const identity = alice.identity.link;

  it("list the identity that signed a card that the store made, with the name and the mailbox of the card", async () => {
    const queryable = await aliceQueryable();
    const card = await makeCardIn(queryable, "Alice");
    expect(await writtenCardsIn(queryable)).toEqual([{ identity, card, name: "Alice", mailbox: home.link, at: 1_000 }]);
  });

  it("list a row of each card that the store made, each found by its link", async () => {
    const queryable = await aliceQueryable();
    const [atHome, atWork] = [await makeCardIn(queryable, "Alice"), await makeCardIn(queryable, "Alice at work", work)];
    expect(await writtenCardsIn(queryable)).toHaveLength(2);
    expect(await writtenCardsIn(queryable, writtenCards.rowsWhere("card", atWork))).toEqual([
      { identity, card: atWork, name: "Alice at work", mailbox: work.link, at: 1_000 },
    ]);
    expect(await writtenCardsIn(queryable, writtenCards.rowsWhere("card", atHome))).toEqual([
      { identity, card: atHome, name: "Alice", mailbox: home.link, at: 1_000 },
    ]);
  });
});

describe("the written cards of a store that was closed before it signed a card that it was asked to", () => {
  it("list the card once the store is opened again and its host answers what is held", async () => {
    const queryable = await aliceQueryable();
    await queryable.store.commit([requestToSign(alice.identity, cardOf("Alice", home))]);
    expect(await writtenCardsIn(queryable)).toEqual([]);
    await hostOver(queryable).answerHeldRequests();
    expect((await writtenCardsIn(queryable)).map(({ name }) => name)).toEqual(["Alice"]);
  });
});

describe("two stores that each made a card and recorded the card of the other", () => {
  it("each list the card it made among its written cards and the card of the other among its contacts, and neither the other way", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(alice, bob);
    await recordCardOf(bob, alice);
    for (const [own, other] of [
      [alice, bob],
      [bob, alice],
    ] as const) {
      expect((await writtenCardsIn(own.queryable)).map(({ card }) => card)).toEqual([own.card.link]);
      expect((await contactsIn(own.queryable)).map(({ card }) => card)).toEqual([other.card.link]);
    }
  });

  it("list among their written cards no message that they wrote", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(bob, alice);
    await say(alice, bob, "hello");
    expect((await writtenCardsIn(alice.queryable)).map(({ card }) => card)).toEqual([alice.card.link]);
  });
});
