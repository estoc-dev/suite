import { signatureSchema, signedIdentitySchema } from "@estoc/identity";
import { outboundSchema, send, UndeliveredMessage } from "@estoc/mailbox";
import { LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { perform, writtenObjectSchema } from "@estoc/store";
import { assert, describe, expect, it } from "vitest";
import { messageSchema, sendMessage } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  noteSchema,
  receiveWhatWaits,
  recordCardOf,
  sendRequestOf,
  writeNote,
} from "./correspondents.ts";
import { blobCountOf, messagesIn, recordedIn, signatures } from "./fixtures.ts";

async function aliceWithContactBob() {
  const correspondents = new Correspondents();
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  return { alice, bob, body: await writeNote(alice, "hi Bob") };
}

const sendFrom = (from: Correspondent, request: ReturnType<typeof sendRequestOf>) =>
  perform(from.tasks, sendMessage, request, from.environment);

describe("Send Message", () => {
  it("gives a Signature by the actor over a Message of the body to the identifier of the card", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const { result } = await sendFrom(alice, sendRequestOf(alice, bob, body.link));
    const signature = await signatures.read(result.data.message.link, alice.store);
    expect(signature.signedIdentity.link).toBe(alice.signedIdentity.link);
    const message = await readObject(alice.store, signature.object, messageSchema);
    expect(message.data.to.link).toBe(bob.signedIdentity.identity.identifier);
    expect(message.data.body.link).toBe(body.link);
  });

  it("sends the closure of that Signature to the mailbox of the card, and gives the Outbound of it", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const { result } = await sendFrom(alice, sendRequestOf(alice, bob, body.link));
    const outbound = await readObject(alice.store, result.data.outbound.link, outboundSchema);
    expect(outbound.data.bundle.link).toBe(result.data.message.link);
    expect(outbound.data.mailbox.link).toBe(bob.inbox.mailbox);

    const delivery = await bob.inbox.receive(bob.queue.takeOne());
    expect(delivery?.bundle).toBe(result.data.message.link);
    expect((await readObject(bob.store, body.link, noteSchema)).data.text).toBe("hi Bob");
  });

  it("commits the Signature, a Written Object of it at the time its Message says, and the Outbound, and nothing else", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const recordedBefore = await recordedIn(alice.store);
    const { result, commits } = await sendFrom(alice, sendRequestOf(alice, bob, body.link));
    const [first, writtenObjectLink, outbound, ...others] = commits;
    expect(first).toBe(result.data.message.link);
    expect(outbound).toBe(result.data.outbound.link);
    expect(others).toEqual([]);
    assert.exists(writtenObjectLink);
    const writtenObject = await readObjectNaming(alice.store, writtenObjectLink, writtenObjectSchema);
    const signature = await signatures.read(result.data.message.link, alice.store);
    const { at } = (await readObject(alice.store, signature.object, messageSchema)).data;
    expect(writtenObject?.data).toEqual({ object: result.data.message, at });
    expect(await recordedIn(alice.store)).toEqual([...recordedBefore, writtenObjectLink, outbound]);
  });

  it("lists the message among those of the store that sent it, from its actor", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const { result } = await sendFrom(alice, sendRequestOf(alice, bob, body.link));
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

  it("says that its actor takes a Signed Identity and its card a Signature, and says no schema for its body", () => {
    expect(sendMessage.targetSchemas).toEqual({ actor: signedIdentitySchema, card: signatureSchema });
  });

  it("fails for a card that the store holds and did not record, and writes and sends nothing", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    const closure = await bob.store.closure(bob.card);
    await alice.store.commit({ roots: [bob.card], blobs: [...closure.values()] });
    const body = await writeNote(alice, "hi Bob");
    const blobCount = await blobCountOf(alice.store);
    await expect(sendFrom(alice, sendRequestOf(alice, bob, body.link))).rejects.toThrow(bob.card);
    expect(await blobCountOf(alice.store)).toBe(blobCount);
    expect(bob.queue.take()).toEqual([]);
  });

  it("fails for a body the store does not hold, and writes and sends nothing", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const elsewhere = await writeNote(bob, "held by Bob alone");
    const blobCount = await blobCountOf(alice.store);
    await expect(sendFrom(alice, sendRequestOf(alice, bob, elsewhere.link))).rejects.toThrow(elsewhere.link);
    expect(await blobCountOf(alice.store)).toBe(blobCount);
    expect(bob.queue.take()).toEqual([]);
  });

  it("fails for an actor of whose keys the store records no Secret Key, and writes and sends nothing", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const closure = await bob.store.closure(bob.signedIdentity.link);
    await alice.store.commit({ roots: [bob.signedIdentity.link], blobs: [...closure.values()] });
    const blobCount = await blobCountOf(alice.store);
    const request = { ...sendRequestOf(alice, bob, body.link), actor: new LinkValue(bob.signedIdentity.link) };
    await expect(sendFrom(alice, request)).rejects.toThrow(bob.signedIdentity.link);
    expect(await blobCountOf(alice.store)).toBe(blobCount);
    expect(bob.queue.take()).toEqual([]);
  });

  it("fails as the transport does when the mailbox turns back what it sends, holds the message it wrote and records no Outbound", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    bob.queue.turnBack("later");
    const sending = sendFrom(alice, sendRequestOf(alice, bob, body.link));
    await expect(sending).rejects.toThrow(UndeliveredMessage);
    await expect(sending).rejects.toMatchObject({ kind: "later" });
    expect((await messagesIn(alice.store)).map((message) => message.body)).toEqual([body.link]);
    const outbounds = await Promise.all(
      (await recordedIn(alice.store)).map((link) => readObjectNaming(alice.store, link, outboundSchema)),
    );
    expect(outbounds.filter((outbound) => outbound !== undefined)).toEqual([]);
  });

  it("writes a message that Send of the mailbox sends again by the same root, and that the other side lists once", async () => {
    const correspondents = new Correspondents({ lost: (deliveryIndex) => deliveryIndex === 0 });
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(bob, alice);
    const body = await writeNote(alice, "hi Bob");
    const { result } = await sendFrom(alice, sendRequestOf(alice, bob, body.link));
    await receiveWhatWaits(bob);
    expect(await messagesIn(bob.store)).toEqual([]);

    const again = { root: result.data.message, mailbox: new LinkValue(bob.inbox.mailbox) };
    await perform(alice.tasks, send, again, alice.environment);
    await perform(alice.tasks, send, again, alice.environment);
    await receiveWhatWaits(bob);
    expect((await messagesIn(bob.store)).map(({ message }) => message)).toEqual([result.data.message.link]);
    expect(await messagesIn(alice.store)).toEqual(await messagesIn(bob.store));
  });
});
