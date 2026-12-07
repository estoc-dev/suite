import { signedIdentitySchema } from "@estoc/identity";
import { LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { perform, writtenObjectSchema } from "@estoc/store";
import { assert, describe, expect, it } from "vitest";
import { messageSchema, writeMessage } from "../src/index.ts";
import { type Correspondent, Correspondents, recordCardOf, writeNote, writeRequestOf } from "./correspondents.ts";
import { blobCountOf, messagesIn, recordedIn, signatures, tasksOver } from "./fixtures.ts";

async function aliceWithContactBob(correspondents = new Correspondents()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  return { alice, bob, body: await writeNote(alice, "hi Bob") };
}

const writeFrom = (from: Correspondent, request: ReturnType<typeof writeRequestOf>) =>
  perform(from.tasks, writeMessage, request);

describe("Write Message", () => {
  it("gives a Signature by the actor over a Message of the body to the identifier it is asked for", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const { result } = await writeFrom(alice, writeRequestOf(alice, bob, body.link));
    const signature = await signatures.read(result.data.message.link, alice.store);
    expect(signature.signedIdentity.link).toBe(alice.signedIdentity.link);
    const message = await readObject(alice.store, signature.object, messageSchema);
    expect(message.data.to.link).toBe(bob.signedIdentity.identity.identifier);
    expect(message.data.body.link).toBe(body.link);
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
