import { signatureSchema } from "@estoc/identity";
import { type Options, outboundSchema, UndeliveredMessage } from "@estoc/mailbox";
import { DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { assert, describe, expect, it } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { readCollectionRootLinks, receiveObject } from "../../task/test/hosts.ts";
import { sendMessage } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  giveCardOf,
  noteSchema,
  readHeldObject,
  receiveWhatWaits,
  recordCardOf,
  writeMessageFrom,
  writeNote,
} from "./correspondents.ts";
import { messagesIn } from "./fixtures.ts";

async function aliceWithContactBob(correspondents = new Correspondents()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  return { alice, bob, correspondents };
}

async function write(from: Correspondent, to: Correspondent, text = "hello") {
  return (await writeMessageFrom(from, to, await writeNote(from, text))).message;
}

const send = (from: Correspondent, message: Awaited<ReturnType<typeof write>>, environment = from.environment) =>
  from.host.perform(sendMessage.boundTo(environment), encodeObject(sendMessage.requestSchema, { message }));

async function take(message: Link<unknown>, from: Correspondent, at: Correspondent): Promise<void> {
  await receiveObject(at.host, await readHeldObject(from.queryable, message));
}

describe("Send Message", () => {
  it("sends the message with its body to the mailbox of the card that the store recorded of the one it is to", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const message = await write(alice, bob, "hi Bob");
    await send(alice, message);
    const inbound = await bob.inbox.receive(bob.queue.takeOne());
    assert.exists(inbound);
    expect(await readCollectionRootLinks(inbound)).toEqual([message.link]);
    const [listedMessage] = await messagesIn(bob.queryable);
    assert.exists(listedMessage);
    expect(
      new DataObject(await (await bob.queryable.store.readHead()).readObject(listedMessage.body), noteSchema).data.text,
    ).toBe("hi Bob");
  });

  it("gives the Outbound that the store records of the message and of the mailbox", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const message = await write(alice, bob);
    const { outbound } = (await send(alice, message)).result.data;
    expect(await readRootLinks(alice.queryable)).toContain(outbound.link);
    expect(
      new DataObject(await (await alice.queryable.store.readHead()).readObject(outbound.link), outboundSchema).data,
    ).toMatchObject({
      bundle: new LinkValue(message.link),
      mailbox: new LinkValue(bob.mailbox.link),
    });
  });

  it("says that its message takes a Signature", () => {
    expect(sendMessage.targetSchemas).toEqual({ message: signatureSchema });
  });

  it("sends a message that was turned back before, and writes no message", async () => {
    const { alice, bob, correspondents } = await aliceWithContactBob();
    const offline: Options = {
      transports: [
        {
          schema: correspondents.network.transport.schema,
          routeTo: () => ({
            async deliver() {
              throw new UndeliveredMessage("later", "offline");
            },
          }),
        },
      ],
    };
    const message = await write(alice, bob);
    await expect(send(alice, message, offline)).rejects.toMatchObject({ kind: "later" });
    const writtenMessages = await messagesIn(alice.queryable);

    await send(alice, message);
    const inbound = await bob.inbox.receive(bob.queue.takeOne());
    assert.exists(inbound);
    expect(await readCollectionRootLinks(inbound)).toEqual([message.link]);
    expect(await messagesIn(alice.queryable)).toEqual(writtenMessages);
    expect(writtenMessages).toHaveLength(1);
  });

  it("sends a lost message again, and the other side lists it once", async () => {
    const { alice, bob } = await aliceWithContactBob(
      new Correspondents({ isLost: (deliveryIndex) => deliveryIndex === 0 }),
    );
    const message = await write(alice, bob);
    await send(alice, message);
    await receiveWhatWaits(bob);
    expect(await messagesIn(bob.queryable)).toEqual([]);

    await send(alice, message);
    await send(alice, message);
    await receiveWhatWaits(bob);
    expect((await messagesIn(bob.queryable)).map(({ message }) => message)).toEqual([message.link]);
    expect(await messagesIn(alice.queryable)).toEqual(await messagesIn(bob.queryable));
  });

  it("fails for a message that the store took, to one whose card it neither recorded nor took in a message to the signer, and sends nothing", async () => {
    const { alice, bob, correspondents } = await aliceWithContactBob();
    const carol = await correspondents.join("Carol");
    await recordCardOf(carol, bob);
    const message = await write(bob, carol);
    await take(message.link, bob, alice);
    await expect(send(alice, message)).rejects.toThrow(carol.identity.link);
    expect(carol.queue.take()).toEqual([]);
  });

  it("fails for a Signature that is not of a Message, and sends nothing", async () => {
    const { alice, bob } = await aliceWithContactBob();
    await expect(send(alice, alice.card)).rejects.toThrow(alice.card.link);
    expect(bob.queue.take()).toEqual([]);
  });
});

describe("the mailbox that Send Message sends to", () => {
  const mailboxSentTo = async (from: Correspondent, to: Correspondent, message?: Awaited<ReturnType<typeof write>>) => {
    const { outbound } = (await send(from, message ?? (await write(from, to)))).result.data;
    return new DataObject(await (await from.queryable.store.readHead()).readObject(outbound.link), outboundSchema).data
      .mailbox.link;
  };

  async function bobWhoGaveAliceACard(correspondents = new Correspondents()) {
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(alice, bob);
    await giveCardOf(bob, alice);
    await receiveWhatWaits(alice);
    return { alice, bob, correspondents };
  }

  it("is that of a card that the one written to gave in a message to the signer, where the store recorded no card of that one", async () => {
    const { alice, bob } = await bobWhoGaveAliceACard();
    expect(await mailboxSentTo(alice, bob)).toBe(bob.inbox.mailbox);
  });

  it("is that of the card made last, where an earlier one was given in a message and the later one recorded", async () => {
    const { alice, bob, correspondents } = await bobWhoGaveAliceACard();
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await recordCardOf(bobAtWork, alice);
    expect(await mailboxSentTo(alice, bob)).toBe(bobAtWork.inbox.mailbox);
  });

  it("is that of the card made last, where an earlier one was recorded and the later one given in a message", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(alice, bob);
    await recordCardOf(bob, alice);
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await giveCardOf(bobAtWork, alice);
    await receiveWhatWaits(alice);
    expect(await mailboxSentTo(alice, bob)).toBe(bobAtWork.inbox.mailbox);
  });

  it("is that of the card made last, where an earlier one came after it", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(alice, bob);
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await recordCardOf(bobAtWork, alice);
    await giveCardOf(bob, alice);
    await receiveWhatWaits(alice);
    expect(await mailboxSentTo(alice, bob)).toBe(bobAtWork.inbox.mailbox);
  });

  it("is not that of a later card that the one written to gave in a message to another, which the store took", async () => {
    const { alice, bob, correspondents } = await bobWhoGaveAliceACard();
    const carol = await correspondents.join("Carol");
    await recordCardOf(carol, bob);
    const bobForCarol = await correspondents.makeCardFor(bob, "Bob for Carol");
    const { message } = await giveCardOf(bobForCarol, carol);
    await take(message.link, bob, alice);
    expect(await mailboxSentTo(alice, bob)).toBe(bob.inbox.mailbox);
  });

  it("is that of a card made after the message was written, each time the message is sent from then on", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(bob, alice);
    const message = await write(alice, bob);
    expect(await mailboxSentTo(alice, bob, message)).toBe(bob.inbox.mailbox);

    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await recordCardOf(bobAtWork, alice);
    expect(await mailboxSentTo(alice, bob, message)).toBe(bobAtWork.inbox.mailbox);
    expect(await mailboxSentTo(alice, bob, message)).toBe(bobAtWork.inbox.mailbox);
  });
});
