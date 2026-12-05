import type { SignedIdentityObject } from "@estoc/identity";
import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { type UniformCollection, writtenObjectsOf } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { messageSchema, messages, type SignedMessageData } from "../src/index.ts";
import {
  contactsIn,
  type HeldObject,
  heldWith,
  messagesIn,
  newStore,
  publish,
  receive,
  secretKey,
  signatures,
  storeHolding,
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
    const [store, signed] = [newStore(), await signedBy(toBob)];
    await receive(signed, store);
    expect(await messagesIn(store)).toEqual([
      { from: aliceIdentifier, message: signed.link, to: bobIdentifier, body: hello.link, at: 7 },
    ]);
    expect(await contactsIn(store)).toEqual([]);
  });

  it("list a row of each Signature where two keys of one identity signed the same Message", async () => {
    const [byRoot, byLaptop] = [await signedBy(toBob), await signedBy(toBob, laptop)];
    const store = await storeHolding(byRoot, byLaptop);
    expect((await messagesIn(store)).map(({ message }) => message).sort()).toEqual([byRoot.link, byLaptop.link].sort());
  });

  it("give the messages to an identifier and those from one, asked by each", async () => {
    const [fromAlice, fromBob] = [
      await signedBy(toBob),
      await signedBy(messageOf(alice, noteOf("hello to you"), 9), bobKey, bob),
    ];
    const store = await storeHolding(fromAlice, fromBob);
    const linksIn = async (rows: UniformCollection<SignedMessageData>) =>
      (await messagesIn(store, rows)).map(({ message }) => message);
    expect(await linksIn(messages)).toEqual([fromAlice.link, fromBob.link]);
    expect(await linksIn(messages.rowsWhere("to", new LinkValue(aliceIdentifier)))).toEqual([fromBob.link]);
    expect(await linksIn(messages.rowsWhere("from", new LinkValue(aliceIdentifier)))).toEqual([fromAlice.link]);
  });

  it("list no Message that no Signature the store holds signs", async () => {
    expect(await messagesIn(await storeHolding(toBob))).toEqual([]);
  });

  it("list no Signature over an object that is not a Message", async () => {
    expect(await messagesIn(await storeHolding(await signedBy(hello)))).toEqual([]);
  });

  it("list no Signature over a Message that does not verify, beside one that does", async () => {
    const [overHello, signed] = [await signatures.sign(hello, aliceKey.signer, alice), await signedBy(toBob, laptop)];
    const retargeted = encodeObject(signatures.schema, {
      signedIdentity: new LinkValue(alice.link),
      object: new LinkValue(toBob.link as Link<never>),
      signature: overHello.signature,
    });
    const store = await storeHolding({ link: retargeted.link, blobs: [...overHello.blobs, retargeted.bytes] }, signed);
    expect((await messagesIn(store)).map(({ message }) => message)).toEqual([signed.link]);
  });

  describe("of an identity that takes out the key that signed a message", () => {
    const withoutLaptop = publish(aliceKey.signer, { prior: alice, at: 500 });

    it("list the message that came before that identity version", async () => {
      const [store, signed] = [newStore(), await signedBy(toBob, laptop)];
      await receive(signed, store, 1_000);
      await receive(await withoutLaptop, store, 2_000);
      expect((await messagesIn(store)).map(({ message }) => message)).toEqual([signed.link]);
    });

    it("list no message that came after that identity version, and list the one another key signed", async () => {
      const [store, byLaptop, byRoot] = [newStore(), await signedBy(toBob, laptop), await signedBy(toBob)];
      await receive(await withoutLaptop, store, 1_000);
      await receive(byLaptop, store, 2_000);
      await receive(byRoot, store, 2_000);
      expect((await messagesIn(store)).map(({ message }) => message)).toEqual([byRoot.link]);
    });
  });

  it("lose a message when a crisis of its identity comes that cuts it", async () => {
    const [store, signed] = [newStore(), await signedBy(toBob)];
    await receive(signed, store, 1_000);
    const crisis = await publish(aliceKey.signer, { prior: alice, isCrisis: true, at: 500 });
    await store.commit({ roots: [crisis.link], blobs: crisis.blobs });
    await store.commit(writtenObjectsOf([crisis.link], 2_000));
    expect(await messagesIn(store)).toEqual([]);
  });
});
