import { signedIdentitySchema } from "@estoc/identity";
import { dispatchSchema } from "@estoc/mailbox";
import { DataObject, decodeBlob, encodeObject, LinkValue, objectFitting } from "@estoc/object";
import { writtenObjectSchema, writtenObjectsOf } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { linksOf } from "../../task/test/hosts.ts";
import { messageSchema, writeMessage } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  recordCardOf,
  writeNote,
  writeRequestDataOf,
  writeRequestOf,
} from "./correspondents.ts";
import { hostOver, messagesIn, readHeadName, signatures } from "./fixtures.ts";

async function aliceWithContactBob(correspondents = new Correspondents()) {
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  return { alice, bob, body: await writeNote(alice, "hi Bob") };
}

const writeFrom = (from: Correspondent, request: ReturnType<typeof writeRequestOf>) =>
  from.host.perform(writeMessage, request);

describe("Write Message", () => {
  it("gives a Signature by the actor over a Message of the body to the identifier it is asked for", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const { result } = await writeFrom(alice, writeRequestOf(alice, bob, body));
    const signature = await signatures.read(
      await (await alice.queryable.store.readHead()).readObject(result.data.message.link),
    );
    expect(signature.signedIdentity.link).toBe(alice.signedIdentity.link);
    const message = new DataObject(
      await (await alice.queryable.store.readHead()).readObject(signature.signedObject),
      messageSchema,
    );
    expect(message.data.to.link).toBe(bob.signedIdentity.identity.identifier);
    expect(message.data.body.link).toBe(body.link);
  });

  it("commits a Written Object of the Signature at the time its Message says and a Dispatch of the Signature to the mailbox of the latest card, which follows none, and nothing else, and sends nothing", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const rootLinksBefore = await readRootLinks(alice.queryable);
    const { result, roots } = await writeFrom(alice, writeRequestOf(alice, bob, body));
    const [writtenObjectLink, dispatchLink, ...others] = linksOf(roots);
    expect(others).toEqual([]);
    assert.exists(writtenObjectLink);
    assert.exists(dispatchLink);
    const writtenObject = await objectFitting(
      await (await alice.queryable.store.readHead()).readObject(writtenObjectLink),
      writtenObjectSchema,
    );
    const signature = await signatures.read(
      await (await alice.queryable.store.readHead()).readObject(result.data.message.link),
    );
    const { at } = new DataObject(
      await (await alice.queryable.store.readHead()).readObject(signature.signedObject),
      messageSchema,
    ).data;
    expect(writtenObject?.data).toEqual({ object: result.data.message, at });
    expect(
      new DataObject(await (await alice.queryable.store.readHead()).readObject(dispatchLink), dispatchSchema).data,
    ).toEqual({ bundle: new LinkValue(result.data.message.link), mailbox: new LinkValue(bob.mailbox.link) });
    expect(await readRootLinks(alice.queryable)).toEqual([...rootLinksBefore, writtenObjectLink, dispatchLink].sort());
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
    await alice.queryable.store.commit({ roots: writtenObjectsOf([bytes], 0), at: 0 });
    const request = encodeObjectLinkingAnywhere(writeMessage.requestSchema, {
      ...writeRequestDataOf(alice, bob, alice.card),
      body: bytes,
    });
    await expect(writeFrom(alice, request)).rejects.toThrow();
    expect(await messagesIn(alice.queryable)).toEqual([]);
  });

  it("gives one message when it is performed twice at one time for one body to one identifier", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    const request = writeRequestOf(alice, bob, body);
    const [first, second] = [
      await hostOver(alice.queryable).perform(writeMessage, request),
      await hostOver(alice.queryable).perform(writeMessage, request),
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
    await alice.queryable.store.commit({ roots: [bob.card], at: 0 });
    const body = await writeNote(alice, "hi Bob");
    const headName = await readHeadName(alice.queryable);
    const writing = writeFrom(alice, writeRequestOf(alice, bob, body));
    await expect(writing).rejects.toThrow(bob.signedIdentity.identity.identifier);
    expect(await readHeadName(alice.queryable)).toBe(headName);
  });

  it("writes a message with a body that the store does not hold, which the store holds once the message is written", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const elsewhere = await writeNote(bob, "held by Bob alone");
    expect(await alice.queryable.store.get(elsewhere.link)).toBeUndefined();
    await writeFrom(alice, writeRequestOf(alice, bob, elsewhere));
    expect(await alice.queryable.store.get(elsewhere.link)).toMatchObject({ bytes: elsewhere.bytes });
  });

  it("fails for an actor of whose keys the store records no Secret Key, and writes nothing", async () => {
    const { alice, bob, body } = await aliceWithContactBob();
    await alice.queryable.store.commit({ roots: [bob.signedIdentity.object], at: 0 });
    const headName = await readHeadName(alice.queryable);
    const request = encodeObject(writeMessage.requestSchema, {
      ...writeRequestDataOf(alice, bob, body),
      actor: bob.signedIdentity.object,
    });
    await expect(writeFrom(alice, request)).rejects.toThrow(bob.signedIdentity.link);
    expect(await readHeadName(alice.queryable)).toBe(headName);
  });
});
