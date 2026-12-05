import { outboundSchema, send, UndeliveredMessage } from "@estoc/mailbox";
import { LinkValue, readObject } from "@estoc/object";
import { perform } from "@estoc/store";
import { assert, describe, expect, it } from "vitest";
import { receiveWhatWaits, recordCardOf, say } from "../../correspondence/test/correspondents.ts";
import { messagesIn, receive } from "../../correspondence/test/fixtures.ts";
import { chatMessagesIn, chatters, identifierOf, sayText, textsWithOutboundIn, writeText } from "./chatters.ts";

async function aliceAndBob(correspondents = chatters()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  await recordCardOf(alice, bob);
  return { alice, bob, a: identifierOf(alice), b: identifierOf(bob) };
}

describe("the chat messages of a store", () => {
  it("list the texts of two that each recorded the card of the other by when each was written, those of the other as from a contact and its own as from none", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    await sayText(alice, bob, "hi Bob");
    await receiveWhatWaits(bob);
    await sayText(bob, alice, "hi Alice");
    await receiveWhatWaits(alice);
    await sayText(alice, bob, "lunch at noon?");
    await receiveWhatWaits(bob);

    expect(await chatMessagesIn(alice)).toEqual([
      [a, b, "hi Bob", false],
      [b, a, "hi Alice", true],
      [a, b, "lunch at noon?", false],
    ]);
    expect(await chatMessagesIn(bob)).toEqual([
      [a, b, "hi Bob", true],
      [b, a, "hi Alice", false],
      [a, b, "lunch at noon?", true],
    ]);
  });

  it("list a text of one whose card the store did not record as from no contact, until the store records that card", async () => {
    const correspondents = chatters();
    const [bob, carol] = [await correspondents.join("Bob"), await correspondents.join("Carol")];
    await recordCardOf(bob, carol);
    await sayText(carol, bob, "hi Bob, Carol here");
    await receiveWhatWaits(bob);
    const [b, c] = [identifierOf(bob), identifierOf(carol)];
    expect(await chatMessagesIn(bob)).toEqual([[c, b, "hi Bob, Carol here", false]]);

    await recordCardOf(carol, bob);
    expect(await chatMessagesIn(bob)).toEqual([[c, b, "hi Bob, Carol here", true]]);
  });

  it("list once a text of one of whom the store recorded two cards", async () => {
    const correspondents = chatters();
    const { alice, bob, a, b } = await aliceAndBob(correspondents);
    await recordCardOf(await correspondents.makeCardFor(alice, "Alice at work"), bob);
    await sayText(alice, bob, "hi Bob");
    await receiveWhatWaits(bob);
    expect(await chatMessagesIn(bob)).toEqual([[a, b, "hi Bob", true]]);
  });

  it("leave out a message whose body is not a Text", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    await say(alice, bob, "a note, not a text");
    await sayText(alice, bob, "hi Bob");
    await receiveWhatWaits(bob);
    expect(await messagesIn(bob.store)).toHaveLength(2);
    expect(await chatMessagesIn(bob)).toEqual([[a, b, "hi Bob", true]]);
  });

  it("list a text to another identity that was handed on to the store, as a row says nothing of whom the store is", async () => {
    const correspondents = chatters();
    const { alice, bob, a, b } = await aliceAndBob(correspondents);
    const carol = await correspondents.join("Carol");
    await sayText(alice, bob, "hi Bob");
    const [written] = await messagesIn(alice.store);
    assert.exists(written);
    const blobs = [...(await alice.store.closure(written.message)).values()];
    await receive({ link: written.message, blobs }, carol.store);
    expect(await chatMessagesIn(carol)).toEqual([[a, b, "hi Bob", false]]);
  });

  it("list a text that the store wrote as with no Outbound until the store sends it, and one that came in as with none", async () => {
    const { alice, bob } = await aliceAndBob();
    const request = await writeText(alice, bob, "hi Bob");
    expect(await textsWithOutboundIn(alice)).toEqual([["hi Bob", false]]);

    await perform(alice.tasks, send, request, alice.environment);
    expect(await textsWithOutboundIn(alice)).toEqual([["hi Bob", true]]);
    await receiveWhatWaits(bob);
    expect(await textsWithOutboundIn(bob)).toEqual([["hi Bob", false]]);
  });

  it("list a text that came in as with no Outbound when the Outbound that its sender recorded came in too", async () => {
    const { alice, bob } = await aliceAndBob();
    const request = await writeText(alice, bob, "hi Bob");
    const { outbound } = (await perform(alice.tasks, send, request, alice.environment)).result.data;
    await perform(alice.tasks, send, { root: outbound, mailbox: request.mailbox }, alice.environment);
    await receiveWhatWaits(bob);

    expect((await readObject(bob.store, outbound.link, outboundSchema)).data.bundle).toEqual(request.root);
    expect(await textsWithOutboundIn(bob)).toEqual([["hi Bob", false]]);
    expect(await textsWithOutboundIn(alice)).toEqual([["hi Bob", true]]);
  });

  it("list a text that came in as with an Outbound once the store sends it on, to whichever mailbox", async () => {
    const correspondents = chatters();
    const { alice, bob } = await aliceAndBob(correspondents);
    const carol = await correspondents.join("Carol");
    await recordCardOf(carol, bob);
    const request = await writeText(alice, bob, "hi Bob");
    await perform(alice.tasks, send, request, alice.environment);
    await receiveWhatWaits(bob);

    const toCarol = { root: request.root, mailbox: new LinkValue(carol.inbox.mailbox) };
    await perform(bob.tasks, send, toCarol, bob.environment);
    await receiveWhatWaits(carol);
    expect(await textsWithOutboundIn(bob)).toEqual([["hi Bob", true]]);
    expect(await textsWithOutboundIn(carol)).toEqual([["hi Bob", false]]);
  });

  it("list a text as with no Outbound after a send of it that the mailbox turned back", async () => {
    const { alice, bob } = await aliceAndBob();
    const request = await writeText(alice, bob, "hi Bob");
    bob.queue.turnBack("gone");
    await expect(perform(alice.tasks, send, request, alice.environment)).rejects.toThrow(UndeliveredMessage);
    expect(await textsWithOutboundIn(alice)).toEqual([["hi Bob", false]]);
  });

  it("list once a text that the store sent twice, next to one that it wrote and did not send", async () => {
    const { alice, bob } = await aliceAndBob();
    const request = await writeText(alice, bob, "hi Bob");
    await perform(alice.tasks, send, request, alice.environment);
    await perform(alice.tasks, send, request, alice.environment);
    await writeText(alice, bob, "lunch at noon?");
    expect(await textsWithOutboundIn(alice)).toEqual([
      ["hi Bob", true],
      ["lunch at noon?", false],
    ]);
  });
});
