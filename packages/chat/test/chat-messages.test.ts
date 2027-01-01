import { messageSchema, sendMessage } from "@estoc/correspondence";
import { encodeObject } from "@estoc/object";
import { QueryableSnapshot } from "@estoc/query";
import { assert, describe, expect, it } from "vitest";
import { readHeldObject, receiveWhatWaits, recordCardOf, say } from "../../correspondence/test/correspondents.ts";
import { messagesIn, receive } from "../../correspondence/test/fixtures.ts";
import { signAt } from "../../keyring/test/signing.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { chatMessages, textSchema } from "../src/index.ts";
import { chatMessagesIn, chatters, sayText, writeText } from "./chatters.ts";

async function aliceAndBob(correspondents = chatters()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  await recordCardOf(alice, bob);
  return { alice, bob, a: alice.identity.link, b: bob.identity.link };
}

describe("the chat messages of a store", () => {
  it("list the texts of two that each recorded the card of the other by when each was written, those that the store sent as with an Outbound and those that came in as with none", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    await sayText(alice, bob, "hi Bob");
    await receiveWhatWaits(bob);
    await sayText(bob, alice, "hi Alice");
    await receiveWhatWaits(alice);
    await sayText(alice, bob, "lunch at noon?");
    await receiveWhatWaits(bob);

    expect(await chatMessagesIn(alice)).toEqual([
      [a, b, "hi Bob", true],
      [b, a, "hi Alice", false],
      [a, b, "lunch at noon?", true],
    ]);
    expect(await chatMessagesIn(bob)).toEqual([
      [a, b, "hi Bob", false],
      [b, a, "hi Alice", true],
      [a, b, "lunch at noon?", false],
    ]);
  });

  it("list a text that the store wrote as with no Outbound until the store sends it, and then with the message as the bundle that its Outbound names", async () => {
    const { alice, bob, a, b } = await aliceAndBob();
    const { message } = await writeText(alice, bob, "hi Bob");
    expect(await chatMessagesIn(alice)).toEqual([[a, b, "hi Bob", false]]);
    await alice.host.perform(
      sendMessage.boundTo(alice.environment),
      encodeObject(sendMessage.requestSchema, { message }),
    );
    expect(await chatMessagesIn(alice)).toEqual([[a, b, "hi Bob", true]]);
    const rows = await readRows(
      new QueryableSnapshot(alice.queryable, await alice.queryable.store.readHead()),
      chatMessages,
    );
    expect(rows.map(({ data }) => data.outboundBundle?.link)).toEqual([message.link]);
  });

  it("list twice one text that the store was asked to sign at two times, and once one that it was asked to sign twice at one time", async () => {
    const { alice, bob } = await aliceAndBob();
    const messageAt = (at: number) =>
      encodeObject(messageSchema, { to: bob.identity.object, body: encodeObject(textSchema, { text: "hi" }), at });
    for (const at of [1, 2, 2]) await signAt(alice.host, alice.queryable, alice.identity, messageAt(at));
    expect((await chatMessagesIn(alice)).map(([, , text]) => text)).toEqual(["hi", "hi"]);
  });

  it("list a text of one whose card the store did not record", async () => {
    const correspondents = chatters();
    const [bob, carol] = [await correspondents.join("Bob"), await correspondents.join("Carol")];
    await recordCardOf(bob, carol);
    await sayText(carol, bob, "hi Bob, Carol here");
    await receiveWhatWaits(bob);
    expect(await chatMessagesIn(bob)).toEqual([[carol.identity.link, bob.identity.link, "hi Bob, Carol here", false]]);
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
    const [writtenMessage] = await messagesIn(alice.queryable);
    assert.exists(writtenMessage);
    await receive(await readHeldObject(alice.queryable, writtenMessage.message), carol.queryable);
    expect(await chatMessagesIn(carol)).toEqual([[a, b, "hi Bob", false]]);
  });
});
