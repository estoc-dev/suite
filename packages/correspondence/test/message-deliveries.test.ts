import { DataObject, encodeObject, type Link } from "@estoc/object";
import { assert, describe, expect, it } from "vitest";
import { requestToSign } from "../../keyring/test/signing.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { receiveObject } from "../../task/test/hosts.ts";
import { messageDeliveries, messageSchema } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  giveCardOf,
  noteSchema,
  readHeldObject,
  receiveWhatWaits,
  recordCardOf,
  requestToDeliver,
  say,
  send,
  writeMessageFrom,
  writeNote,
} from "./correspondents.ts";
import { deliveriesIn, messagesIn } from "./fixtures.ts";

async function aliceWithContactBob(correspondents = new Correspondents()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  return { alice, bob, correspondents };
}

async function write(from: Correspondent, to: Correspondent, text = "hello") {
  return (await writeMessageFrom(from, to, await writeNote(from, text))).message;
}

async function take(message: Link<unknown>, from: Correspondent, at: Correspondent): Promise<void> {
  await receiveObject(at.host, await readHeldObject(from.queryable, message));
}

describe("the message deliveries of a store", () => {
  const unsent = { isAwaited: false, isAccepted: undefined, problem: undefined };

  it("list a message that the store wrote as with no outcome, and as accepted once it was delivered, by which the one it is to reads it", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const { link: message } = await write(alice, bob, "hi Bob");
    const row = { message, mailbox: bob.mailbox.link, ...unsent };
    expect(await deliveriesIn(alice.queryable)).toEqual([row]);
    await send(message, alice);
    expect(await deliveriesIn(alice.queryable)).toEqual([{ ...row, isAccepted: true }]);

    await receiveWhatWaits(bob);
    const [listedMessage] = await messagesIn(bob.queryable);
    assert.exists(listedMessage);
    expect(listedMessage.message).toBe(message);
    expect(new DataObject(await readHeldObject(bob.queryable, listedMessage.body), noteSchema).data.text).toBe(
      "hi Bob",
    );
  });

  it("name the Sign Object that each message was signed for", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const body = await writeNote(alice, "hi Bob");
    const message = encodeObject(messageSchema, { to: bob.identity.object, body, at: 5 });
    const request = requestToSign(alice.identity, message);
    await alice.host.write(request);
    const rows = await readRows(await alice.host.reading(), messageDeliveries);
    expect(rows.map(({ data }) => data.signRequest.link)).toEqual([request.link]);
  });

  it("list once, as awaited, a message that two requests with no outcome ask to deliver", async () => {
    const { alice, bob, correspondents } = await aliceWithContactBob();
    const { link: message } = await write(alice, bob);
    await alice.queryable.store.commit([await requestToDeliver(message, alice)]);
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await recordCardOf(bobAtWork, alice);
    await alice.queryable.store.commit([await requestToDeliver(message, alice)]);
    expect(await deliveriesIn(alice.queryable)).toEqual([
      { message, mailbox: bobAtWork.mailbox.link, ...unsent, isAwaited: true },
    ]);
  });

  it("list what came of the last of the sends of a message, and the other side lists the message once", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const { link: message } = await write(alice, bob);
    const row = { message, mailbox: bob.mailbox.link, isAwaited: false };
    const problem = "the queue turns it back";
    bob.queue.turnBack("refused");
    await send(message, alice);
    expect(await deliveriesIn(alice.queryable)).toEqual([{ ...row, isAccepted: false, problem }]);
    bob.queue.turnBack("unknown");
    await send(message, alice);
    expect(await deliveriesIn(alice.queryable)).toEqual([{ ...row, isAccepted: undefined, problem }]);
    bob.queue.turnBack(undefined);
    await send(message, alice);
    expect(await deliveriesIn(alice.queryable)).toEqual([{ ...row, isAccepted: true, problem: undefined }]);

    await receiveWhatWaits(bob);
    expect((await messagesIn(bob.queryable)).map((listed) => listed.message)).toEqual([message]);
  });

  it("list each of two messages by what came of its own sends", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const [sentMessage, unsentMessage] = [await write(alice, bob, "hi Bob"), await write(alice, bob, "lunch at noon?")];
    await send(sentMessage.link, alice);
    const deliveries = await deliveriesIn(alice.queryable);
    expect(new Map(deliveries.map(({ message, isAccepted }) => [message, isAccepted]))).toEqual(
      new Map([
        [sentMessage.link, true],
        [unsentMessage.link, undefined],
      ]),
    );
  });

  it("list no message that came in", async () => {
    const { alice, bob } = await aliceWithContactBob();
    await recordCardOf(alice, bob);
    await say(alice, bob, "hi Bob");
    await receiveWhatWaits(bob);
    expect(await messagesIn(bob.queryable)).toHaveLength(1);
    expect(await deliveriesIn(bob.queryable)).toEqual([]);
  });

  it("list no message to one who gave no card that the store recorded or took in a message to the signer", async () => {
    const { alice, correspondents } = await aliceWithContactBob();
    const carol = await correspondents.join("Carol");
    await write(alice, carol);
    expect(await messagesIn(alice.queryable)).toHaveLength(1);
    expect(await deliveriesIn(alice.queryable)).toEqual([]);
  });
});

describe("the mailbox that a message delivery names", () => {
  async function mailboxTo(to: Correspondent, from: Correspondent, message?: Link<unknown>): Promise<Link<unknown>> {
    const asked = message ?? (await write(from, to)).link;
    const delivery = (await deliveriesIn(from.queryable)).find((listed) => listed.message === asked);
    assert.exists(delivery);
    return delivery.mailbox;
  }

  async function bobWhoGaveAliceACard(correspondents = new Correspondents()) {
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(alice, bob);
    await giveCardOf(bob, alice);
    await receiveWhatWaits(alice);
    return { alice, bob, correspondents };
  }

  it("is that of a card that the one written to gave in a message to the signer, where the store recorded no card of that one", async () => {
    const { alice, bob } = await bobWhoGaveAliceACard();
    expect(await mailboxTo(bob, alice)).toBe(bob.mailbox.link);
  });

  it("is that of the card made last, where an earlier one was given in a message and the later one recorded", async () => {
    const { alice, bob, correspondents } = await bobWhoGaveAliceACard();
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await recordCardOf(bobAtWork, alice);
    expect(await mailboxTo(bob, alice)).toBe(bobAtWork.mailbox.link);
  });

  it("is that of the card made last, where an earlier one was recorded and the later one given in a message", async () => {
    const { alice, bob, correspondents } = await aliceWithContactBob();
    await recordCardOf(alice, bob);
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await giveCardOf(bobAtWork, alice);
    await receiveWhatWaits(alice);
    expect(await mailboxTo(bob, alice)).toBe(bobAtWork.mailbox.link);
  });

  it("is that of the card made last, where an earlier one came after it", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(alice, bob);
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await recordCardOf(bobAtWork, alice);
    await giveCardOf(bob, alice);
    await receiveWhatWaits(alice);
    expect(await mailboxTo(bob, alice)).toBe(bobAtWork.mailbox.link);
  });

  it("is not that of a later card that the one written to gave in a message to another, which the store took", async () => {
    const { alice, bob, correspondents } = await bobWhoGaveAliceACard();
    const carol = await correspondents.join("Carol");
    await recordCardOf(carol, bob);
    const bobForCarol = await correspondents.makeCardFor(bob, "Bob for Carol");
    const { message } = await giveCardOf(bobForCarol, carol);
    await take(message.link, bob, alice);
    expect(await mailboxTo(bob, alice)).toBe(bob.mailbox.link);
  });

  it("is that of a card made after the message was written and sent, where it is sent again", async () => {
    const { alice, bob, correspondents } = await aliceWithContactBob();
    const { link: message } = await write(alice, bob);
    bob.queue.turnBack("gone");
    await send(message, alice);
    expect(await mailboxTo(bob, alice, message)).toBe(bob.mailbox.link);

    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await recordCardOf(bobAtWork, alice);
    expect(await mailboxTo(bob, alice, message)).toBe(bobAtWork.mailbox.link);
    await send(message, alice);
    expect(bobAtWork.queue.take()).toHaveLength(1);
  });
});
