import { signedIdentitySchema } from "@estoc/identity";
import { DataObject, decodeBlob, encodeObject, objectFitting, type SchemaObject } from "@estoc/object";
import { writtenObjectSchema, writtenObjectsOf } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { statementLinksIn } from "../../record/test/statements-read.ts";
import { wrappedStoreOf } from "../../record/test/stores.ts";
import { messageSchema, writeMessage } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  recordCardOf,
  writeNote,
  writeRequestDataOf,
  writeRequestOf,
} from "./correspondents.ts";
import { messagesIn, revisionOf, signatures, tasksOver } from "./fixtures.ts";

async function aliceWithContactBob(correspondents = new Correspondents()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  return { alice, bob, body: await writeNote(alice, "hi Bob") };
}

const writeFrom = (from: Correspondent, request: ReturnType<typeof writeRequestOf>) =>
  writeMessage.perform(from.tasks, request);

describe("Write Message", () => {
  it("gives a Signature by the actor over a Message of the body to the identifier it is asked for", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const { result } = await writeFrom(alice, writeRequestOf(alice, bob, body));
    const signature = await signatures.read(
      await (await alice.queryable.store.snapshot()).readObject(result.data.message.link),
    );
    expect(signature.signedIdentity.link).toBe(alice.signedIdentity.link);
    const message = new DataObject(
      await (await alice.queryable.store.snapshot()).readObject(signature.signedObject),
      messageSchema,
    );
    expect(message.data.to.link).toBe(bob.signedIdentity.identity.identifier);
    expect(message.data.body.link).toBe(body.link);
  });

  it("commits a Written Object of the Signature at the time its Message says, and nothing else, and sends nothing", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const recordedBefore = await statementLinksIn(alice.queryable);
    const { result, commits } = await writeFrom(alice, writeRequestOf(alice, bob, body));
    const [writtenObjectLink, ...others] = commits;
    expect(others).toEqual([]);
    assert.exists(writtenObjectLink);
    const writtenObject = await objectFitting(
      await (await alice.queryable.store.snapshot()).readObject(writtenObjectLink),
      writtenObjectSchema,
    );
    const signature = await signatures.read(
      await (await alice.queryable.store.snapshot()).readObject(result.data.message.link),
    );
    const { at } = new DataObject(
      await (await alice.queryable.store.snapshot()).readObject(signature.signedObject),
      messageSchema,
    ).data;
    expect(writtenObject?.data).toEqual({ object: result.data.message, at });
    expect(await statementLinksIn(alice.queryable)).toEqual([...recordedBefore, writtenObjectLink].sort());
    expect(bob.queue.take()).toEqual([]);
  });

  it("lists the message among those of the store that wrote it, from its actor", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const { result } = await writeFrom(alice, writeRequestOf(alice, bob, body));
    expect(await messagesIn(alice.queryable)).toEqual([
      {
        from: alice.signedIdentity.identity.identifier,
        message: result.data.message.link,
        to: bob.signedIdentity.identity.identifier,
        body: body.link,
        at: expect.any(Number),
      },
    ]);
  });

  it("writes no message of a body that is not an object", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const bytes = decodeBlob(new Uint8Array([1, 2, 3]));
    await alice.queryable.store.commit({ roots: writtenObjectsOf([bytes], 0) });
    // why: written as an object of any fields, as the compiler refuses a request whose body is no object, which a
    // request written elsewhere can link to.
    const request = new DataObject(
      encodeObject<SchemaObject>(writeMessage.requestSchema, {
        ...writeRequestDataOf(alice, bob, alice.card),
        body: bytes,
      }),
      writeMessage.requestSchema,
    );
    await expect(writeFrom(alice, request)).rejects.toThrow();
    expect(await messagesIn(alice.queryable)).toEqual([]);
  });

  it("gives one message when it is performed twice at one time for one body to one identifier", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const request = writeRequestOf(alice, bob, body);
    const [first, second] = [
      await writeMessage.perform(tasksOver(alice.queryable), request),
      await writeMessage.perform(tasksOver(alice.queryable), request),
    ];
    expect(second.result.data.message.link).toBe(first.result.data.message.link);
    expect((await messagesIn(alice.queryable)).map(({ message }) => message)).toEqual([first.result.data.message.link]);
  });

  it("says that its actor takes a Signed Identity, and says no schema for whom it is to nor for its body", () => {
    expect(writeMessage.targetSchemas).toEqual({ actor: signedIdentitySchema });
  });

  it("fails for one whose card the store holds, and neither recorded nor took in a message, and writes nothing", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await wrappedStoreOf(alice.queryable.store).commit({ roots: [bob.card] });
    const body = await writeNote(alice, "hi Bob");
    const revision = await revisionOf(alice.queryable);
    const writing = writeFrom(alice, writeRequestOf(alice, bob, body));
    await expect(writing).rejects.toThrow(bob.signedIdentity.identity.identifier);
    expect(await revisionOf(alice.queryable)).toBe(revision);
  });

  it("fails for a body the store does not hold, and writes nothing", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const elsewhere = await writeNote(bob, "held by Bob alone");
    const revision = await revisionOf(alice.queryable);
    await expect(writeFrom(alice, writeRequestOf(alice, bob, elsewhere))).rejects.toThrow(elsewhere.link);
    expect(await revisionOf(alice.queryable)).toBe(revision);
  });

  it("fails for an actor of whose keys the store records no Secret Key, and writes nothing", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    await wrappedStoreOf(alice.queryable.store).commit({ roots: [bob.signedIdentity.object] });
    const revision = await revisionOf(alice.queryable);
    const request = encodeObject(writeMessage.requestSchema, {
      ...writeRequestDataOf(alice, bob, body),
      actor: bob.signedIdentity.object,
    });
    await expect(writeFrom(alice, request)).rejects.toThrow(bob.signedIdentity.link);
    expect(await revisionOf(alice.queryable)).toBe(revision);
  });
});
