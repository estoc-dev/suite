import type { UniformCollection } from "@estoc/collection";
import type { SignedIdentityObject } from "@estoc/identity";
import { outboundSchema, send, UndeliveredMessage } from "@estoc/mailbox";
import { blobsOf, encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { perform } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { messageSchema, messages, type SignedMessageData, writeMessage } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  receiveWhatWaits,
  recordCardOf,
  writeNote,
  writeRequestOf,
} from "./correspondents.ts";
import {
  contactsIn,
  type HeldObject,
  heldWith,
  messagesIn,
  messagesWithOutboundIn,
  newQueryable,
  publish,
  queryableHolding,
  receive,
  secretKey,
  signatures,
} from "./fixtures.ts";

const [aliceKey, laptop, bobKey] = [secretKey(1), secretKey(2), secretKey(3)];
const alice = await publish(aliceKey.signer, { agents: [laptop.signer.key], at: 0 });
const bob = await publish(bobKey.signer, { at: 0 });
const [aliceIdentifier, bobIdentifier] = [alice.identity.identifier, bob.identity.identifier];

const noteSchema = schema("Note", { text: string() });

function noteOf(text: string): HeldObject {
  const note = encodeObject(noteSchema, { text });
  return { link: note.link, blobs: blobsOf(note) };
}

function messageOf(to: SignedIdentityObject, body: HeldObject, at: number): HeldObject {
  const message = encodeObject(messageSchema, {
    to: new LinkValue(to.identity.identifier),
    body: new LinkValue(body.link),
    at,
  });
  return { link: message.link, blobs: [...blobsOf(message), ...body.blobs, ...to.blobs] };
}

const signedBy = async (object: HeldObject, by = aliceKey, signedIdentity = alice) =>
  heldWith(await signatures.sign(object, by.signer, signedIdentity), object);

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
    const linksIn = async (rows: UniformCollection<SignedMessageData>) =>
      (await messagesIn(queryable, rows)).map(({ message }) => message);
    expect(await linksIn(messages)).toEqual([fromAlice.link, fromBob.link]);
    expect(await linksIn(messages.rowsWhere("to", new LinkValue(aliceIdentifier)))).toEqual([fromBob.link]);
    expect(await linksIn(messages.rowsWhere("from", new LinkValue(aliceIdentifier)))).toEqual([fromAlice.link]);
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
      signedIdentity: new LinkValue(alice.link),
      object: new LinkValue(toBob.link as Link<never>),
      signature: overHello.signature,
    });
    const queryable = await queryableHolding(
      { link: retargeted.link, blobs: [...overHello.blobs, retargeted.bytes] },
      signed,
    );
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

describe("the messages of a store, as to whether it records an Outbound of each", () => {
  async function aliceWithContactBob(correspondents = new Correspondents()) {
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await recordCardOf(bob, alice);
    return { alice, bob, correspondents };
  }

  async function write(from: Correspondent, to: Correspondent, text = "hello") {
    const body = await writeNote(from, text);
    return (await perform(from.tasks, writeMessage, writeRequestOf(from, to, body.link))).result.data.message;
  }

  const sendRequestOf = <T>(message: LinkValue<T>, to: Correspondent) => ({
    root: message,
    mailbox: new LinkValue(to.inbox.mailbox),
  });

  it("list a message that the store wrote as with none until the store sends it, and one that came in as with none", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const message = await write(alice, bob);
    expect(await messagesWithOutboundIn(alice.queryable)).toEqual([[message.link, undefined]]);

    await perform(alice.tasks, send, sendRequestOf(message, bob), alice.environment);
    expect(await messagesWithOutboundIn(alice.queryable)).toEqual([[message.link, message.link]]);
    await receiveWhatWaits(bob);
    expect(await messagesWithOutboundIn(bob.queryable)).toEqual([[message.link, undefined]]);
  });

  it("list a message that came in as with none when the Outbound that its sender recorded came in too", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const message = await write(alice, bob);
    const { outbound } = (await perform(alice.tasks, send, sendRequestOf(message, bob), alice.environment)).result.data;
    await perform(alice.tasks, send, sendRequestOf(outbound, bob), alice.environment);
    await receiveWhatWaits(bob);

    expect((await readObject(bob.queryable.store, outbound.link, outboundSchema)).data.bundle).toEqual(message);
    expect(await messagesWithOutboundIn(bob.queryable)).toEqual([[message.link, undefined]]);
    expect(await messagesWithOutboundIn(alice.queryable)).toEqual([[message.link, message.link]]);
  });

  it("list a message that came in as with one once the store sends it on, to whichever mailbox", async () => {
    const { alice, bob, correspondents } = await aliceWithContactBob();
    const carol = await correspondents.join("Carol");
    await recordCardOf(carol, bob);
    const message = await write(alice, bob);
    await perform(alice.tasks, send, sendRequestOf(message, bob), alice.environment);
    await receiveWhatWaits(bob);

    await perform(bob.tasks, send, sendRequestOf(message, carol), bob.environment);
    await receiveWhatWaits(carol);
    expect(await messagesWithOutboundIn(bob.queryable)).toEqual([[message.link, message.link]]);
    expect(await messagesWithOutboundIn(carol.queryable)).toEqual([[message.link, undefined]]);
  });

  it("list a message as with none after a send of it that the mailbox turned back", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const message = await write(alice, bob);
    bob.queue.turnBack("gone");
    await expect(perform(alice.tasks, send, sendRequestOf(message, bob), alice.environment)).rejects.toThrow(
      UndeliveredMessage,
    );
    expect(await messagesWithOutboundIn(alice.queryable)).toEqual([[message.link, undefined]]);
  });

  it("list once a message that the store sent twice, next to one that it wrote and did not send", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const sent = await write(alice, bob, "hi Bob");
    await perform(alice.tasks, send, sendRequestOf(sent, bob), alice.environment);
    await perform(alice.tasks, send, sendRequestOf(sent, bob), alice.environment);
    const unsent = await write(alice, bob, "lunch at noon?");
    expect(await messagesWithOutboundIn(alice.queryable)).toEqual([
      [sent.link, sent.link],
      [unsent.link, undefined],
    ]);
  });
});
