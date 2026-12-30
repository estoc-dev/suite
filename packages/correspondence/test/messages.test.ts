import type { SignedIdentity } from "@estoc/identity";
import { send, UndeliveredMessage, undeliveredDispatches } from "@estoc/mailbox";
import { type Blob, encodeObject, type TaggedObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { messageSchema, messages } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  deliverDispatchesOf,
  receiveWhatWaits,
  recordCardOf,
  writeMessageFrom,
  writeNote,
} from "./correspondents.ts";
import {
  contactsIn,
  messagesIn,
  messagesWithUndeliveredIn,
  newQueryable,
  publish,
  queryableHolding,
  receive,
  secretKey,
  signatures,
} from "./fixtures.ts";

const [aliceKey, laptop, bobKey] = [secretKey(1), secretKey(2), secretKey(3)];
const alice = await publish(aliceKey.signer, { agents: [laptop.signer.publicKey], at: 0 });
const bob = await publish(bobKey.signer, { at: 0 });
const [aliceIdentifier, bobIdentifier] = [alice.identity.identifier, bob.identity.identifier];

const noteSchema = schema("Note", { text: string() });

const noteOf = (text: string) => encodeObject(noteSchema, { text });

const messageOf = (to: SignedIdentity, body: TaggedObject, at: number) =>
  encodeObject(messageSchema, { to: to.identity.root.object, body, at });

const signedBy = (object: TaggedObject, by = aliceKey, signedIdentity = alice) =>
  signatures.sign(object, by.signer, signedIdentity);

const hello = noteOf("hello");
const toBob = messageOf(bob, hello, 7);

describe("the messages of a store", () => {
  it("list who signed, the Signature, and the to, body and at of a Message that came in a bundle, of a signer that is no contact", async () => {
    const [queryable, signed] = [newQueryable(), await signedBy(toBob)];
    await receive(signed, queryable);
    expect(await messagesIn(queryable)).toEqual([
      { from: aliceIdentifier, message: signed.link, to: bobIdentifier, body: hello.link, at: 7 },
    ]);
    expect(await contactsIn(queryable)).toEqual([]);
  });

  it("list a row of each Signature where two keys of one identity signed the same Message", async () => {
    const [byRoot, byLaptop] = [await signedBy(toBob), await signedBy(toBob, laptop)];
    const queryable = await queryableHolding(byRoot, byLaptop);
    expect((await messagesIn(queryable)).map(({ message }) => message).sort()).toEqual(
      [byRoot.link, byLaptop.link].sort(),
    );
  });

  it("give the messages to an identifier and those from one, asked by each", async () => {
    const [fromAlice, fromBob] = [
      await signedBy(toBob),
      await signedBy(messageOf(alice, noteOf("hello to you"), 9), bobKey, bob),
    ];
    const queryable = await queryableHolding(fromAlice, fromBob);
    const linksIn = async (rows: typeof messages) => (await messagesIn(queryable, rows)).map(({ message }) => message);
    expect(await linksIn(messages)).toEqual([fromAlice.link, fromBob.link]);
    expect(await linksIn(messages.rowsWhere("to", aliceIdentifier))).toEqual([fromBob.link]);
    expect(await linksIn(messages.rowsWhere("from", aliceIdentifier))).toEqual([fromAlice.link]);
  });

  it("list no Message that no Signature the store holds signs", async () => {
    expect(await messagesIn(await queryableHolding(toBob))).toEqual([]);
  });

  it("list no Signature over an object that is not a Message", async () => {
    expect(await messagesIn(await queryableHolding(await signedBy(hello)))).toEqual([]);
  });

  it("list no Signature over a Message that does not verify, beside one that does", async () => {
    const [overHello, signed] = [await signatures.sign(hello, aliceKey.signer, alice), await signedBy(toBob, laptop)];
    const retargeted = encodeObject(signatures.schema, {
      signedIdentity: alice.object,
      object: toBob,
      signature: overHello.signature,
    });
    const queryable = await queryableHolding(retargeted, signed);
    expect((await messagesIn(queryable)).map(({ message }) => message)).toEqual([signed.link]);
  });

  describe("of an identity that takes out the key that signed a message", () => {
    const withoutLaptop = publish(aliceKey.signer, { prior: alice, at: 500 });

    it("list the message that came before that identity version", async () => {
      const [queryable, signed] = [newQueryable(), await signedBy(toBob, laptop)];
      await receive(signed, queryable, 1_000);
      await receive(await withoutLaptop, queryable, 2_000);
      expect((await messagesIn(queryable)).map(({ message }) => message)).toEqual([signed.link]);
    });

    it("list no message that came after that identity version, and list the one another key signed", async () => {
      const [queryable, byLaptop, byRoot] = [newQueryable(), await signedBy(toBob, laptop), await signedBy(toBob)];
      await receive(await withoutLaptop, queryable, 1_000);
      await receive(byLaptop, queryable, 2_000);
      await receive(byRoot, queryable, 2_000);
      expect((await messagesIn(queryable)).map(({ message }) => message)).toEqual([byRoot.link]);
    });
  });
});

describe("the messages of a store, as to whether a Dispatch of each is undelivered", () => {
  async function aliceWithContactBob(correspondents = new Correspondents()) {
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(bob, alice);
    return { alice, bob, correspondents };
  }

  async function write(from: Correspondent, to: Correspondent, text = "hello") {
    const body = await writeNote(from, text);
    return (await writeMessageFrom(from, to, body)).message;
  }

  const sendFrom = (from: Correspondent, root: Blob, to: Correspondent) =>
    from.host.perform(send, encodeObject(send.requestSchema, { root, mailbox: to.mailbox }));

  it("list a message that the store wrote as with one until its Dispatch is delivered, and one that came in as with none", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const message = await write(alice, bob);
    expect(await messagesWithUndeliveredIn(alice.queryable)).toEqual([[message.link, message.link]]);

    await deliverDispatchesOf(alice);
    expect(await messagesWithUndeliveredIn(alice.queryable)).toEqual([[message.link, undefined]]);
    await receiveWhatWaits(bob);
    expect(await messagesWithUndeliveredIn(bob.queryable)).toEqual([[message.link, undefined]]);
  });

  it("list a message that came in as with none when the Dispatch that its sender recorded came in too", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const message = await write(alice, bob);
    const [waiting] = await (await alice.host.reading()).bind(undeliveredDispatches).readRoots();
    assert.exists(waiting);
    const { dispatch } = waiting.data;
    await sendFrom(alice, await waiting.readLinkedBlob(dispatch.link), bob);
    await deliverDispatchesOf(alice);
    await receiveWhatWaits(bob);

    expect(await bob.queryable.store.get(dispatch.link)).toBeDefined();
    expect(await messagesWithUndeliveredIn(bob.queryable)).toEqual([[message.link, undefined]]);
  });

  it("list a message that came in as with one once the store sends it on, to whichever mailbox, until that Dispatch is delivered", async () => {
    const { alice, bob, correspondents } = await aliceWithContactBob();
    const carol = await correspondents.join("Carol");
    const message = await write(alice, bob);
    await deliverDispatchesOf(alice);
    await receiveWhatWaits(bob);

    await sendFrom(bob, message, carol);
    expect(await messagesWithUndeliveredIn(bob.queryable)).toEqual([[message.link, message.link]]);
    await deliverDispatchesOf(bob);
    await receiveWhatWaits(carol);
    expect(await messagesWithUndeliveredIn(bob.queryable)).toEqual([[message.link, undefined]]);
    expect(await messagesWithUndeliveredIn(carol.queryable)).toEqual([[message.link, undefined]]);
  });

  it("list a message as with one after its mailbox turned its Dispatch back", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const message = await write(alice, bob);
    bob.queue.turnBack("gone");
    await expect(deliverDispatchesOf(alice)).rejects.toThrow(UndeliveredMessage);
    expect(await messagesWithUndeliveredIn(alice.queryable)).toEqual([[message.link, message.link]]);
  });

  it("list once a message that two undelivered Dispatches name, next to one whose Dispatch was delivered", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const delivered = await write(alice, bob, "hi Bob");
    await deliverDispatchesOf(alice);
    const waiting = await write(alice, bob, "lunch at noon?");
    await sendFrom(alice, waiting, bob);
    expect(await (await alice.host.reading()).bind(undeliveredDispatches).readRootCount()).toBe(2);
    expect(await messagesWithUndeliveredIn(alice.queryable)).toEqual([
      [delivered.link, undefined],
      [waiting.link, waiting.link],
    ]);
  });
});
