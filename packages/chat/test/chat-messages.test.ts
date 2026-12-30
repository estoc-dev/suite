import { QueryableSnapshot } from "@estoc/query";
import { assert, describe, expect, it } from "vitest";
import {
  deliverDispatchesOf,
  readHeldObject,
  receiveWhatWaits,
  recordCardOf,
  say,
} from "../../correspondence/test/correspondents.ts";
import { messagesIn, receive } from "../../correspondence/test/fixtures.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { chatMessages, writeTextMessage } from "../src/index.ts";
import { chatMessagesIn, chatters, identifierOf, sayText, textRequestOf } from "./chatters.ts";

async function aliceAndBob(correspondents = chatters()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  await recordCardOf(alice, bob);
  return { alice, bob, a: identifierOf(alice), b: identifierOf(bob) };
}

describe("the chat messages of a store", () => {
  it("list the texts of two that each recorded the card of the other by when each was written, those whose Dispatch was delivered and those that came in as with no undelivered Dispatch", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    await sayText(alice, bob, "hi Bob");
    await receiveWhatWaits(bob);
    await sayText(bob, alice, "hi Alice");
    await receiveWhatWaits(alice);
    await sayText(alice, bob, "lunch at noon?");
    await receiveWhatWaits(bob);

    expect(await chatMessagesIn(alice)).toEqual([
      [a, b, "hi Bob", false],
      [b, a, "hi Alice", false],
      [a, b, "lunch at noon?", false],
    ]);
    expect(await chatMessagesIn(bob)).toEqual([
      [a, b, "hi Bob", false],
      [b, a, "hi Alice", false],
      [a, b, "lunch at noon?", false],
    ]);
  });

  it("list a text that the store wrote with the message as the bundle that its undelivered Dispatch names, until that Dispatch is delivered", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    const { result } = await alice.host.perform(writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    const rows = await readRows(
      new QueryableSnapshot(alice.queryable, await alice.queryable.store.readHead()),
      chatMessages,
    );
    expect(rows.map(({ data }) => data.undeliveredBundle?.link)).toEqual([result.data.message.link]);
    await deliverDispatchesOf(alice);
    expect(await chatMessagesIn(alice)).toEqual([[a, b, "hi Bob", false]]);
  });

  it("list a text of one whose card the store did not record", async () => {
    const correspondents = chatters();
    const [bob, carol] = [await correspondents.join("Bob"), await correspondents.join("Carol")];
    await recordCardOf(bob, carol);
    await sayText(carol, bob, "hi Bob, Carol here");
    await receiveWhatWaits(bob);
    expect(await chatMessagesIn(bob)).toEqual([[identifierOf(carol), identifierOf(bob), "hi Bob, Carol here", false]]);
  });

  it("leave out a message whose body is not a Text", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    await say(alice, bob, "a note, not a text");
    await sayText(alice, bob, "hi Bob");
    await receiveWhatWaits(bob);
    expect(await messagesIn(bob.queryable)).toHaveLength(2);
    expect(await chatMessagesIn(bob)).toEqual([[a, b, "hi Bob", false]]);
  });

  it("list a text to another identity that was handed on to the store, as a row says nothing of whom the store is", async () => {
    const correspondents = chatters();
    const { alice, bob, a, b } = await aliceAndBob(correspondents);
    const carol = await correspondents.join("Carol");
    await sayText(alice, bob, "hi Bob");
    const [written] = await messagesIn(alice.queryable);
    assert.exists(written);
    await receive(await readHeldObject(alice.queryable, written.message), carol.queryable);
    expect(await chatMessagesIn(carol)).toEqual([[a, b, "hi Bob", false]]);
  });
});
