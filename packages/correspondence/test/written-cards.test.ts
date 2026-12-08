import type { CollectionQueryable } from "@estoc/collection";
import { LinkValue } from "@estoc/object";
import { perform } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { makeCard, writtenCards } from "../src/index.ts";
import { Correspondents, recordCardOf, say } from "./correspondents.ts";
import {
  contactsIn,
  mailboxNamed,
  publish,
  queryableHolding,
  receive,
  recordSecretKey,
  secretKey,
  tasksOver,
  writtenCardsIn,
} from "./fixtures.ts";

const aliceKey = secretKey(1);
const alice = await publish(aliceKey.signer, { at: 0 });
const [home, work] = [mailboxNamed("home"), mailboxNamed("work")];

async function aliceQueryable(signedIdentity = alice): Promise<CollectionQueryable> {
  const queryable = await queryableHolding(alice, signedIdentity, home, work);
  await recordSecretKey(queryable.store, aliceKey);
  return queryable;
}

const makeCardIn = async (queryable: CollectionQueryable, name: string, mailbox = home, at = 1_000) =>
  (
    await perform(tasksOver(queryable, at), makeCard, {
      actor: new LinkValue(alice.link),
      name,
      mailbox: new LinkValue(mailbox.link),
    })
  ).result.data.card.link;

describe("the written cards of a store", () => {
  const { identifier } = alice.identity;

  it("list the Signed Identity that signed a card that the store made, with its identifier and the name and the mailbox of the card", async () => {
    const queryable = await aliceQueryable();
    const card = await makeCardIn(queryable, "Alice");
    expect(await writtenCardsIn(queryable)).toEqual([
      { signedIdentity: alice.link, identifier, card, name: "Alice", mailbox: home.link, at: 1_000 },
    ]);
  });

  it("list the identity version that signed a card, which the store was asked to make with an earlier one", async () => {
    const laterAlice = await publish(aliceKey.signer, { prior: alice, at: 500 });
    const queryable = await aliceQueryable(laterAlice);
    const card = await makeCardIn(queryable, "Alice");
    expect(await writtenCardsIn(queryable)).toEqual([
      { signedIdentity: laterAlice.link, identifier, card, name: "Alice", mailbox: home.link, at: 1_000 },
    ]);
  });

  it("list the identity version that signed a card and not the one that came since", async () => {
    const queryable = await aliceQueryable();
    const card = await makeCardIn(queryable, "Alice");
    await receive(await publish(aliceKey.signer, { prior: alice, at: 1_500 }), queryable, 2_000);
    expect(await writtenCardsIn(queryable)).toEqual([
      { signedIdentity: alice.link, identifier, card, name: "Alice", mailbox: home.link, at: 1_000 },
    ]);
  });

  it("keep a card that an agent key signed after a version of its identity comes that takes the key out, and the store records no other key of the identity", async () => {
    const [rootKey, deviceKey] = [secretKey(11), secretKey(12)];
    const withDevice = await publish(rootKey.signer, { agents: [deviceKey.signer.key], at: 0 });
    const queryable = await queryableHolding(withDevice, home);
    await recordSecretKey(queryable.store, deviceKey);
    const { card } = (
      await perform(tasksOver(queryable), makeCard, {
        actor: new LinkValue(withDevice.link),
        name: "Alice",
        mailbox: new LinkValue(home.link),
      })
    ).result.data;
    await receive(await publish(rootKey.signer, { prior: withDevice, at: 1_500 }), queryable, 2_000);
    expect(await writtenCardsIn(queryable)).toEqual([
      {
        signedIdentity: withDevice.link,
        identifier: withDevice.identity.identifier,
        card: card.link,
        name: "Alice",
        mailbox: home.link,
        at: 1_000,
      },
    ]);
  });

  it("list a row of each card that the store made, each found by its link", async () => {
    const queryable = await aliceQueryable();
    const [atHome, atWork] = [await makeCardIn(queryable, "Alice"), await makeCardIn(queryable, "Alice at work", work)];
    expect(await writtenCardsIn(queryable)).toHaveLength(2);
    expect(await writtenCardsIn(queryable, writtenCards.rowsWhere("card", new LinkValue(atWork)))).toEqual([
      { signedIdentity: alice.link, identifier, card: atWork, name: "Alice at work", mailbox: work.link, at: 1_000 },
    ]);
    expect(await writtenCardsIn(queryable, writtenCards.rowsWhere("card", new LinkValue(atHome)))).toEqual([
      { signedIdentity: alice.link, identifier, card: atHome, name: "Alice", mailbox: home.link, at: 1_000 },
    ]);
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
      expect((await writtenCardsIn(own.queryable)).map(({ card }) => card)).toEqual([own.card]);
      expect((await contactsIn(own.queryable)).map(({ card }) => card)).toEqual([other.card]);
    }
  });

  it("list among their written cards no message that they wrote", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(bob, alice);
    await say(alice, bob, "hello");
    expect((await writtenCardsIn(alice.queryable)).map(({ card }) => card)).toEqual([alice.card]);
  });
});
