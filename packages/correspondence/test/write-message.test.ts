import { signedIdentitySchema } from "@estoc/identity";
import { type Options, send, UndeliveredMessage } from "@estoc/mailbox";
import { type Link, LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { perform, ReceiveBundleTask, writtenObjectSchema } from "@estoc/store";
import { assert, describe, expect, it } from "vitest";
import { messageSchema, writeMessage } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  giveCardOf,
  noteSchema,
  receiveWhatWaits,
  recordCardOf,
  sendRequestOf,
  writeNote,
  writeRequestOf,
} from "./correspondents.ts";
import { blobCountOf, messagesIn, recordedIn, signatures, tasksOver } from "./fixtures.ts";

async function aliceWithContactBob(correspondents = new Correspondents()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  return { alice, bob, body: await writeNote(alice, "hi Bob") };
}

const writeFrom = (from: Correspondent, request: ReturnType<typeof writeRequestOf>) =>
  perform(from.tasks, writeMessage, request);

describe("Write Message", () => {
  it("gives a Signature by the actor over a Message of the body to the identifier it is asked for, and the mailbox of the card that the store recorded of that one", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const { result } = await writeFrom(alice, writeRequestOf(alice, bob, body.link));
    const signature = await signatures.read(result.data.message.link, alice.store);
    expect(signature.signedIdentity.link).toBe(alice.signedIdentity.link);
    const message = await readObject(alice.store, signature.object, messageSchema);
    expect(message.data.to.link).toBe(bob.signedIdentity.identity.identifier);
    expect(message.data.body.link).toBe(body.link);
    expect(result.data.mailbox.link).toBe(bob.inbox.mailbox);
  });

  it("commits the Signature and a Written Object of it at the time its Message says, and nothing else, and sends nothing", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const recordedBefore = await recordedIn(alice.store);
    const { result, commits } = await writeFrom(alice, writeRequestOf(alice, bob, body.link));
    const [first, writtenObjectLink, ...others] = commits;
    expect(first).toBe(result.data.message.link);
    expect(others).toEqual([]);
    assert.exists(writtenObjectLink);
    const writtenObject = await readObjectNaming(alice.store, writtenObjectLink, writtenObjectSchema);
    const signature = await signatures.read(result.data.message.link, alice.store);
    const { at } = (await readObject(alice.store, signature.object, messageSchema)).data;
    expect(writtenObject?.data).toEqual({ object: result.data.message, at });
    expect(await recordedIn(alice.store)).toEqual([...recordedBefore, writtenObjectLink]);
    expect(bob.queue.take()).toEqual([]);
  });

  it("lists the message among those of the store that wrote it, from its actor", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const { result } = await writeFrom(alice, writeRequestOf(alice, bob, body.link));
    expect(await messagesIn(alice.store)).toEqual([
      {
        from: alice.signedIdentity.identity.identifier,
        message: result.data.message.link,
        to: bob.signedIdentity.identity.identifier,
        body: body.link,
        at: expect.any(Number),
      },
    ]);
  });

  it("gives one message when it is performed twice at one time for one body to one identifier", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const request = writeRequestOf(alice, bob, body.link);
    const [first, second] = [
      await perform(tasksOver(alice.store), writeMessage, request),
      await perform(tasksOver(alice.store), writeMessage, request),
    ];
    expect(second.result.data.message.link).toBe(first.result.data.message.link);
    expect((await messagesIn(alice.store)).map(({ message }) => message)).toEqual([first.result.data.message.link]);
  });

  it("says that its actor takes a Signed Identity, and says no schema for whom it is to nor for its body", () => {
    expect(writeMessage.targetSchemas).toEqual({ actor: signedIdentitySchema });
  });

  it("fails for one whose card the store holds, and neither recorded nor took in a message, and writes nothing", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    const closure = await bob.store.closure(bob.card);
    await alice.store.commit({ roots: [bob.card], blobs: [...closure.values()] });
    const body = await writeNote(alice, "hi Bob");
    const blobCount = await blobCountOf(alice.store);
    const writing = writeFrom(alice, writeRequestOf(alice, bob, body.link));
    await expect(writing).rejects.toThrow(bob.signedIdentity.identity.identifier);
    expect(await blobCountOf(alice.store)).toBe(blobCount);
  });

  it("fails for a body the store does not hold, and writes nothing", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const elsewhere = await writeNote(bob, "held by Bob alone");
    const blobCount = await blobCountOf(alice.store);
    await expect(writeFrom(alice, writeRequestOf(alice, bob, elsewhere.link))).rejects.toThrow(elsewhere.link);
    expect(await blobCountOf(alice.store)).toBe(blobCount);
  });

  it("fails for an actor of whose keys the store records no Secret Key, and writes nothing", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const closure = await bob.store.closure(bob.signedIdentity.link);
    await alice.store.commit({ roots: [bob.signedIdentity.link], blobs: [...closure.values()] });
    const blobCount = await blobCountOf(alice.store);
    const request = { ...writeRequestOf(alice, bob, body.link), actor: new LinkValue(bob.signedIdentity.link) };
    await expect(writeFrom(alice, request)).rejects.toThrow(bob.signedIdentity.link);
    expect(await blobCountOf(alice.store)).toBe(blobCount);
  });
});

describe("the mailbox that Write Message gives", () => {
  const mailboxWrittenTo = async (from: Correspondent, to: Correspondent) => {
    const body = await writeNote(from, "hello");
    return (await writeFrom(from, writeRequestOf(from, to, body.link))).result.data.mailbox.link;
  };

  async function bobWhoGaveAliceACard(correspondents = new Correspondents()) {
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(alice, bob);
    await giveCardOf(bob, alice);
    await receiveWhatWaits(alice);
    return { alice, bob, correspondents };
  }

  it("is that of a card that the one written to gave in a message to the actor, where the store recorded no card of that one", async () => {
    const { alice, bob } = await bobWhoGaveAliceACard();
    expect(await mailboxWrittenTo(alice, bob)).toBe(bob.inbox.mailbox);
  });

  it("is that of the card made last, where an earlier one was given in a message and the later one recorded", async () => {
    const { alice, bob, correspondents } = await bobWhoGaveAliceACard();
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await recordCardOf(bobAtWork, alice);
    expect(await mailboxWrittenTo(alice, bob)).toBe(bobAtWork.inbox.mailbox);
  });

  it("is that of the card made last, where an earlier one was recorded and the later one given in a message", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(alice, bob);
    await recordCardOf(bob, alice);
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await giveCardOf(bobAtWork, alice);
    await receiveWhatWaits(alice);
    expect(await mailboxWrittenTo(alice, bob)).toBe(bobAtWork.inbox.mailbox);
  });

  it("is that of the card made last, where an earlier one came after it", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(alice, bob);
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await recordCardOf(bobAtWork, alice);
    await giveCardOf(bob, alice);
    await receiveWhatWaits(alice);
    expect(await mailboxWrittenTo(alice, bob)).toBe(bobAtWork.inbox.mailbox);
  });

  it("is not that of a later card that the one written to gave in a message to another, which the store took", async () => {
    const { alice, bob, correspondents } = await bobWhoGaveAliceACard();
    const carol = await correspondents.join("Carol");
    await recordCardOf(carol, bob);
    const bobForCarol = await correspondents.makeCardFor(bob, "Bob for Carol");
    const { message } = await giveCardOf(bobForCarol, carol);
    const blobs = [...(await bob.store.closure(message.link)).values()];
    await alice.tasks.run(new ReceiveBundleTask({ link: message.link as Link<never>, blobs: () => blobs }));
    expect(await mailboxWrittenTo(alice, bob)).toBe(bob.inbox.mailbox);
  });
});

describe("what Write Message gives, as the root and mailbox of Send of the mailbox", () => {
  it("sends the message with its body to the mailbox of the card", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const { result } = await writeFrom(alice, writeRequestOf(alice, bob, body.link));
    await perform(alice.tasks, send, sendRequestOf(result.data), alice.environment);
    const delivery = await bob.inbox.receive(bob.queue.takeOne());
    expect(delivery?.bundle).toBe(result.data.message.link);
    expect((await readObject(bob.store, body.link, noteSchema)).data.text).toBe("hi Bob");
  });

  it("sends each of two messages turned back before to the mailbox of the card it was written to, and writes no message", async () => {
    const correspondents = new Correspondents();
    const { alice, bob, body } = await aliceWithContactBob(correspondents);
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
    const toHome = (await writeFrom(alice, writeRequestOf(alice, bob, body.link))).result.data;
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await recordCardOf(bobAtWork, alice);
    const toWork = (await writeFrom(alice, writeRequestOf(alice, bob, body.link))).result.data;
    for (const written of [toHome, toWork]) {
      const sending = perform(alice.tasks, send, sendRequestOf(written), offline);
      await expect(sending).rejects.toMatchObject({ kind: "later" });
    }
    const writtenMessages = await messagesIn(alice.store);

    for (const written of [toHome, toWork]) {
      await perform(alice.tasks, send, sendRequestOf(written), alice.environment);
    }
    expect((await bob.inbox.receive(bob.queue.takeOne()))?.bundle).toBe(toHome.message.link);
    expect((await bobAtWork.inbox.receive(bobAtWork.queue.takeOne()))?.bundle).toBe(toWork.message.link);
    expect(toWork.message.link).not.toBe(toHome.message.link);
    expect(await messagesIn(alice.store)).toEqual(writtenMessages);
    expect(writtenMessages).toHaveLength(2);
  });

  it("sends a lost message again by the same root, and the other side lists it once", async () => {
    const { alice, bob, body } = await aliceWithContactBob(
      new Correspondents({ lost: (deliveryIndex) => deliveryIndex === 0 }),
    );
    const { result } = await writeFrom(alice, writeRequestOf(alice, bob, body.link));
    const request = sendRequestOf(result.data);
    await perform(alice.tasks, send, request, alice.environment);
    await receiveWhatWaits(bob);
    expect(await messagesIn(bob.store)).toEqual([]);

    await perform(alice.tasks, send, request, alice.environment);
    await perform(alice.tasks, send, request, alice.environment);
    await receiveWhatWaits(bob);
    expect((await messagesIn(bob.store)).map(({ message }) => message)).toEqual([result.data.message.link]);
    expect(await messagesIn(alice.store)).toEqual(await messagesIn(bob.store));
  });
});
