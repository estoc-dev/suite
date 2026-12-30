import { describe, expect, it } from "vitest";
import { givenCards } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  deliverDispatchesOf,
  giveCardOf,
  receiveWhatWaits,
  recordCardOf,
  say,
  writeAndSend,
  writeMessageFrom,
} from "./correspondents.ts";
import { givenCardsIn, writtenCardsIn } from "./fixtures.ts";

async function aliceAndBob(correspondents = new Correspondents()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(alice, bob);
  return {
    correspondents,
    alice,
    bob,
    a: alice.signedIdentity.identity.identifier,
    b: bob.signedIdentity.identity.identifier,
  };
}

describe("the given cards of a store", () => {
  it("list a message whose body is a card that its signer signed, at the store that wrote it and at the one that took it, by who gave the card to whom and the name, the mailbox and the time of the card", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    const { message } = await giveCardOf(bob, alice);
    await receiveWhatWaits(alice);
    const [{ at } = { at: undefined }] = await writtenCardsIn(bob.queryable);
    const row = {
      from: b,
      to: a,
      message: message.link,
      card: bob.card.link,
      name: "Bob",
      mailbox: bob.inbox.mailbox,
      at,
    };
    expect(await givenCardsIn(bob.queryable)).toEqual([{ ...row, undeliveredBundle: undefined }]);
    expect(await givenCardsIn(alice.queryable)).toEqual([{ ...row, undeliveredBundle: undefined }]);
  });

  it("list a card that the store wrote a message of as undelivered until the Dispatch of that message is delivered", async () => {
    const { alice, bob } = await aliceAndBob();
    const written = await writeMessageFrom(bob, alice, bob.card);
    expect((await givenCardsIn(bob.queryable)).map(({ undeliveredBundle }) => undeliveredBundle)).toEqual([
      written.message.link,
    ]);
    await deliverDispatchesOf(bob);
    expect((await givenCardsIn(bob.queryable)).map(({ undeliveredBundle }) => undeliveredBundle)).toEqual([undefined]);
  });

  it("list no message whose body is no card", async () => {
    const { alice, bob } = await aliceAndBob();
    await say(bob, alice, "hi Alice");
    await receiveWhatWaits(alice);
    expect(await givenCardsIn(bob.queryable)).toEqual([]);
    expect(await givenCardsIn(alice.queryable)).toEqual([]);
  });

  it("list no message whose body is a card that another identity signed", async () => {
    const { correspondents, alice, bob } = await aliceAndBob();
    const carol = await correspondents.join("Carol");
    await recordCardOf(carol, bob);
    await writeAndSend(bob, alice, carol.card);
    await receiveWhatWaits(alice);
    expect(await givenCardsIn(bob.queryable)).toEqual([]);
    expect(await givenCardsIn(alice.queryable)).toEqual([]);
  });

  it("list a row of each message that gives one card, with the bundle that a Dispatch of that message names where the store records no Outbound of it", async () => {
    const { correspondents, alice, bob, a } = await aliceAndBob();
    const carol = await correspondents.join("Carol");
    await recordCardOf(carol, bob);
    const write = (to: Correspondent) => writeMessageFrom(bob, to, bob.card);
    const toAlice = await write(alice);
    await deliverDispatchesOf(bob);
    const toCarol = await write(carol);
    const c = carol.signedIdentity.identity.identifier;
    const rows = (await givenCardsIn(bob.queryable)).map(({ to, message, card, undeliveredBundle }) => [
      to,
      message,
      card,
      undeliveredBundle,
    ]);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        [a, toAlice.message.link, bob.card.link, undefined],
        [c, toCarol.message.link, bob.card.link, toCarol.message.link],
      ]),
    );
  });

  it("give the cards that an identifier gave and those given to one, asked by each", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    const fromBob = await giveCardOf(bob, alice);
    await receiveWhatWaits(alice);
    const fromAlice = await giveCardOf(alice, bob);
    const messagesIn = async (rows: typeof givenCards) =>
      (await givenCardsIn(alice.queryable, rows)).map(({ message }) => message);
    expect(await messagesIn(givenCards.rowsWhere("from", b))).toEqual([fromBob.message.link]);
    expect(await messagesIn(givenCards.rowsWhere("to", b))).toEqual([fromAlice.message.link]);
    expect(await messagesIn(givenCards.rowsWhere("from", a))).toEqual([fromAlice.message.link]);
  });
});
