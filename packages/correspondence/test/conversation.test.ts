import { LinkValue } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { contacts } from "../src/index.ts";
import { Correspondents, linesIn, receiveWhatWaits, recordCardOf, say } from "./correspondents.ts";
import { contactsIn } from "./fixtures.ts";

async function aliceAndBob(correspondents = new Correspondents()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  await recordCardOf(alice, bob);
  return {
    alice,
    bob,
    a: alice.signedIdentity.identity.identifier,
    b: bob.signedIdentity.identity.identifier,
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
    const { alice, bob, a, b } = await aliceAndBob(new Correspondents({ twice: true }));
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

  it("lists a message of one whose card the store did not record, of whom the contacts have no row", async () => {
    const correspondents = new Correspondents();
    const { alice, bob, b } = await aliceAndBob(correspondents);
    const carol = await correspondents.join("Carol");
    await recordCardOf(bob, carol);
    await say(carol, bob, "hi Bob, Carol here");
    await receiveWhatWaits(bob);
    const c = carol.signedIdentity.identity.identifier;
    expect(await linesIn(bob)).toEqual([[c, b, "hi Bob, Carol here"]]);
    expect(await contactsIn(bob.store, contacts.rowsWhere("identifier", new LinkValue(c)))).toEqual([]);
    expect(await contactsIn(bob.store)).toHaveLength(1);
    expect(await linesIn(alice)).toEqual([]);
  });
});
