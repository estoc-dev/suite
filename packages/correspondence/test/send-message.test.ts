import { signatureSchema } from "@estoc/identity";
import { type Options, outboundSchema, UndeliveredMessage } from "@estoc/mailbox";
import { DataObject, encodeObject, type Link, LinkValue, Scope, TaggedObject } from "@estoc/object";
import { assert, describe, expect, it } from "vitest";
import { statementLinksIn } from "../../record/test/statements-read.ts";
import { receiveObject } from "../../task/test/tasks.ts";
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
  return writeMessageFrom(from, to, await writeNote(from, text));
}

const send = (from: Correspondent, written: Awaited<ReturnType<typeof write>>, environment = from.environment) =>
  sendMessage.boundTo(environment).perform(from.tasks, encodeObject(sendMessage.requestSchema, written));

async function take(message: Link<unknown>, from: Correspondent, at: Correspondent): Promise<void> {
  await receiveObject(at.tasks, await readHeldObject(from.queryable, message));
}

describe("Send Message", () => {
  it("sends the message with its body to the mailbox of the card that the store recorded of the one it is to", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const written = await write(alice, bob, "hi Bob");
    await send(alice, written);
    const delivery = await bob.inbox.receive(bob.queue.takeOne());
    expect(delivery?.bundle).toBe(written.message.link);
    const [listed] = await messagesIn(bob.queryable);
    assert.exists(listed);
    expect(
      new DataObject(await (await bob.queryable.store.snapshot()).readObject(listed.body), noteSchema).data.text,
    ).toBe("hi Bob");
  });

  it("sends the message that the store holds, and asks the scope of the request for no blob", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const { message } = await write(alice, bob);
    const request = encodeObject(sendMessage.requestSchema, { message });
    const linksAsked: Link<unknown>[] = [];
    const scopeTellingAsks = new Scope(async (link) => {
      linksAsked.push(link);
      return request.scope.get(link);
    });
    const requestOverScope = new DataObject(new TaggedObject(request, scopeTellingAsks), sendMessage.requestSchema);
    await sendMessage.boundTo(alice.environment).perform(alice.tasks, requestOverScope);
    expect((await bob.inbox.receive(bob.queue.takeOne()))?.bundle).toBe(message.link);
    expect(linksAsked).toEqual([]);
  });

  it("gives the Outbound that the store records of the message and of the mailbox", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const written = await write(alice, bob);
    const { outbound } = (await send(alice, written)).result.data;
    expect(await statementLinksIn(alice.queryable)).toContain(outbound.link);
    expect(
      new DataObject(await (await alice.queryable.store.snapshot()).readObject(outbound.link), outboundSchema).data,
    ).toMatchObject({
      bundle: new LinkValue(written.message.link),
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
    const written = await write(alice, bob);
    await expect(send(alice, written, offline)).rejects.toMatchObject({ kind: "later" });
    const writtenMessages = await messagesIn(alice.queryable);

    await send(alice, written);
    expect((await bob.inbox.receive(bob.queue.takeOne()))?.bundle).toBe(written.message.link);
    expect(await messagesIn(alice.queryable)).toEqual(writtenMessages);
    expect(writtenMessages).toHaveLength(1);
  });

  it("sends a lost message again, and the other side lists it once", async () => {
    const { alice, bob } = await aliceWithContactBob(
      new Correspondents({ isLost: (deliveryIndex) => deliveryIndex === 0 }),
    );
    const written = await write(alice, bob);
    await send(alice, written);
    await receiveWhatWaits(bob);
    expect(await messagesIn(bob.queryable)).toEqual([]);

    await send(alice, written);
    await send(alice, written);
    await receiveWhatWaits(bob);
    expect((await messagesIn(bob.queryable)).map(({ message }) => message)).toEqual([written.message.link]);
    expect(await messagesIn(alice.queryable)).toEqual(await messagesIn(bob.queryable));
  });

  it("fails for a message that the store took, to one whose card it neither recorded nor took in a message to the signer, and sends nothing", async () => {
    const { alice, bob, correspondents } = await aliceWithContactBob();
    const carol = await correspondents.join("Carol");
    await recordCardOf(carol, bob);
    const written = await write(bob, carol);
    await take(written.message.link, bob, alice);
    await expect(send(alice, written)).rejects.toThrow(carol.signedIdentity.identity.identifier);
    expect(carol.queue.take()).toEqual([]);
  });

  it("fails for a Signature that is not of a Message, and sends nothing", async () => {
    const { alice, bob } = await aliceWithContactBob();
    await expect(send(alice, { message: alice.card })).rejects.toThrow(alice.card.link);
    expect(bob.queue.take()).toEqual([]);
  });
});

describe("the mailbox that Send Message sends to", () => {
  const mailboxSentTo = async (from: Correspondent, to: Correspondent, written?: Awaited<ReturnType<typeof write>>) => {
    const { outbound } = (await send(from, written ?? (await write(from, to)))).result.data;
    return new DataObject(await (await from.queryable.store.snapshot()).readObject(outbound.link), outboundSchema).data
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
    const written = await write(alice, bob);
    expect(await mailboxSentTo(alice, bob, written)).toBe(bob.inbox.mailbox);

    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await recordCardOf(bobAtWork, alice);
    expect(await mailboxSentTo(alice, bob, written)).toBe(bobAtWork.inbox.mailbox);
    expect(await mailboxSentTo(alice, bob, written)).toBe(bobAtWork.inbox.mailbox);
  });
});
