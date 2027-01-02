import { describe, expect, it } from "vitest";
import { givenCards } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  giveCardOf,
  receiveWhatWaits,
  recordCardOf,
  say,
  send,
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
    a: alice.identity.link,
    b: bob.identity.link,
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
      mailbox: bob.mailbox.link,
      at,
    };
    expect(await givenCardsIn(bob.queryable)).toEqual([row]);
    expect(await givenCardsIn(alice.queryable)).toEqual([row]);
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

  it("list a row of each message that gives one card, whether or not it was sent", async () => {
    const { correspondents, alice, bob, a } = await aliceAndBob();
    const carol = await correspondents.join("Carol");
    await recordCardOf(carol, bob);
    const write = (to: Correspondent) => writeMessageFrom(bob, to, bob.card);
    const [toAlice, toCarol] = [await write(alice), await write(carol)];
    await send(toAlice.message.link, bob);
    const c = carol.identity.link;
    const rows = (await givenCardsIn(bob.queryable)).map(({ to, message, card }) => [to, message, card]);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        [a, toAlice.message.link, bob.card.link],
        [c, toCarol.message.link, bob.card.link],
      ]),
    );
  });

  it("give the cards that an identity gave and those given to one, asked by each", async () => {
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
