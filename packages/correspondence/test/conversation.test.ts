import { openSealedBundle, receiveCiphertext, sealedBundleSchema } from "@estoc/mailbox";
import { encodeObject } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { contacts } from "../src/index.ts";
import { Correspondents, giveCardOf, linesIn, receiveWhatWaits, recordCardOf, say } from "./correspondents.ts";
import { contactsIn } from "./fixtures.ts";

async function aliceAndBob(correspondents = new Correspondents()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  await recordCardOf(alice, bob);
  return {
    alice,
    bob,
    a: alice.identity.link,
    b: bob.identity.link,
  };
}

describe("a conversation of two stores that each recorded the card of the other", () => {
  it("reads the same at each side, by who signed each message, to whom and when it was written", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    await say(alice, bob, "hi Bob");
    await receiveWhatWaits(bob);
    await say(bob, alice, "hi Alice");
    await receiveWhatWaits(alice);
    await say(alice, bob, "lunch at noon?");
    await receiveWhatWaits(bob);

    const lines = [
      [a, b, "hi Bob"],
      [b, a, "hi Alice"],
      [a, b, "lunch at noon?"],
    ];
    expect(await linesIn(alice)).toEqual(lines);
    expect(await linesIn(bob)).toEqual(lines);
  });

  it("lists once a message that arrived twice", async () => {
    const { alice, bob, a, b } = await aliceAndBob(new Correspondents({ deliversTwice: true }));
    await say(alice, bob, "hi Bob");
    await receiveWhatWaits(bob);
    expect(await linesIn(bob)).toEqual([[a, b, "hi Bob"]]);
  });

  it("lists by when each was written the messages that arrived latest first", async () => {
    const { alice, bob, a, b } = await aliceAndBob(new Correspondents({ isLatestFirst: true }));
    await say(alice, bob, "hi Bob");
    await say(alice, bob, "lunch at noon?");
    await receiveWhatWaits(bob);
    expect(await linesIn(bob)).toEqual([
      [a, b, "hi Bob"],
      [a, b, "lunch at noon?"],
    ]);
  });

  it("lists at the one a message is to nothing of what was not received yet", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    await say(alice, bob, "hi Bob");
    expect(await linesIn(alice)).toEqual([[a, b, "hi Bob"]]);
    expect(await linesIn(bob)).toEqual([]);
  });

  it("lists a message that was kept as a Sealed Bundle once that is opened, and not before", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    await say(alice, bob, "hi Bob");
    const sealedBundleData = { mailbox: bob.mailbox, ciphertext: bob.queue.takeOne() };
    await bob.host.perform(receiveCiphertext, encodeObject(receiveCiphertext.requestSchema, sealedBundleData));
    expect(await linesIn(bob)).toEqual([]);

    const sealedBundle = encodeObject(sealedBundleSchema, sealedBundleData);
    await bob.host.perform(openSealedBundle, encodeObject(openSealedBundle.requestSchema, { sealedBundle }));
    expect(await linesIn(bob)).toEqual([[a, b, "hi Bob"]]);
  });

  it("lists a message of one whose card the store did not record, of whom the contacts have no row", async () => {
    const correspondents = new Correspondents();
    const { alice, bob, b } = await aliceAndBob(correspondents);
    const carol = await correspondents.join("Carol");
    await recordCardOf(bob, carol);
    await say(carol, bob, "hi Bob, Carol here");
    await receiveWhatWaits(bob);
    const c = carol.identity.link;
    expect(await linesIn(bob)).toEqual([[c, b, "hi Bob, Carol here"]]);
    expect(await contactsIn(bob.queryable, contacts.rowsWhere("identity", c))).toEqual([]);
    expect(await contactsIn(bob.queryable)).toHaveLength(1);
    expect(await linesIn(alice)).toEqual([]);
  });
});

describe("a conversation of two stores, one of which recorded the card of the other and gave its own in a message", () => {
  async function bobWhoAddedAlice(correspondents = new Correspondents()) {
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(alice, bob);
    await giveCardOf(bob, alice);
    await receiveWhatWaits(alice);
    return {
      correspondents,
      alice,
      bob,
      a: alice.identity.link,
      b: bob.identity.link,
    };
  }

  it("reads the same at each side, where the other recorded no card", async () => {
    const { alice, bob, a, b } = await bobWhoAddedAlice();
    await say(bob, alice, "hi Alice");
    await receiveWhatWaits(alice);
    await say(alice, bob, "hi Bob");
    await receiveWhatWaits(bob);

    const lines = [
      [b, a, "hi Alice"],
      [a, b, "hi Bob"],
    ];
    expect(await linesIn(alice)).toEqual(lines);
    expect(await linesIn(bob)).toEqual(lines);
    expect(await contactsIn(alice.queryable)).toEqual([]);
  });

  it("goes on at the mailbox of a card that one gives in a message after", async () => {
    const { correspondents, alice, bob, a, b } = await bobWhoAddedAlice();
    const aliceAtWork = await correspondents.makeCardFor(alice, "Alice at work");
    await giveCardOf(aliceAtWork, bob);
    await receiveWhatWaits(bob);
    await say(bob, alice, "hi Alice");
    expect(alice.queue.take()).toEqual([]);
    await receiveWhatWaits(aliceAtWork);
    expect(await linesIn(alice)).toEqual([[b, a, "hi Alice"]]);
  });

  it("goes on at the mailbox of a later card that the other records after one given in a message", async () => {
    const { correspondents, alice, bob, a, b } = await bobWhoAddedAlice();
    const aliceAtWork = await correspondents.makeCardFor(alice, "Alice at work");
    await giveCardOf(aliceAtWork, bob);
    await receiveWhatWaits(bob);
    const aliceAtHome = await correspondents.makeCardFor(alice, "Alice at home");
    await recordCardOf(aliceAtHome, bob);
    await say(bob, alice, "hi Alice");
    expect(aliceAtWork.queue.take()).toEqual([]);
    await receiveWhatWaits(aliceAtHome);
    expect(await linesIn(alice)).toEqual([[b, a, "hi Alice"]]);
  });
});
