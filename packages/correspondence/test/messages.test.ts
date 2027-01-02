import { curveScheme, ed25519, ed25519Curve, type Identity, loadIdentity } from "@estoc/identity";
import { signedObjectSchema } from "@estoc/keyring";
import { outboundSchema, send, UndeliveredMessage } from "@estoc/mailbox";
import { type Blob, DataObject, encodeObject, LinkValue, type TaggedObject } from "@estoc/object";
import { QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, type Snapshot, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { requestToSign } from "../../keyring/test/signing.ts";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { messageSchema, messages } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  receiveWhatWaits,
  recordCardOf,
  writeMessageFrom,
  writeNote,
} from "./correspondents.ts";
import {
  contactsIn,
  hostOver,
  messagesIn,
  messagesWithOutboundIn,
  newQueryable,
  ownIdentity,
  queryableHolding,
  receive,
  recordSecretKey,
  signatures,
} from "./fixtures.ts";

const [alice, bob] = [ownIdentity(1), ownIdentity(2)];

const noteSchema = schema("Note", { text: string() });

const noteOf = (text: string) => encodeObject(noteSchema, { text });

const messageOf = (to: Identity, body: TaggedObject, at: number) =>
  encodeObject(messageSchema, { to: to.object, body, at });

const signedBy = (object: TaggedObject, author = alice) => signatures.sign(object, author.secretKey.signer);

const hello = noteOf("hello");
const toBob = messageOf(bob.identity, hello, 7);

describe("the messages of a store", () => {
  it("list who signed, the Signature, and the to, body and at of a Message that came in a bundle, of a signer that is no contact", async () => {
    const [queryable, signedMessage] = [newQueryable(), await signedBy(toBob)];
    await receive(signedMessage, queryable);
    expect(await messagesIn(queryable)).toEqual([
      { from: alice.identity.link, message: signedMessage.link, to: bob.identity.link, body: hello.link, at: 7 },
    ]);
    expect(await contactsIn(queryable)).toEqual([]);
  });

  it("give the messages to an identity and those from one, asked by each", async () => {
    const [fromAlice, fromBob] = [
      await signedBy(toBob),
      await signedBy(messageOf(alice.identity, noteOf("hello to you"), 9), bob),
    ];
    const queryable = await queryableHolding(fromAlice, fromBob);
    const linksIn = async (rows: typeof messages) => (await messagesIn(queryable, rows)).map(({ message }) => message);
    expect(await linksIn(messages)).toEqual([fromAlice.link, fromBob.link]);
    expect(await linksIn(messages.rowsWhere("to", alice.identity.link))).toEqual([fromBob.link]);
    expect(await linksIn(messages.rowsWhere("from", alice.identity.link))).toEqual([fromAlice.link]);
  });

  it("list a Message that the store was asked to sign from the first head that holds its Signed Object", async () => {
    const signingHead = Promise.withResolvers<Snapshot>();
    const store = new (class extends Store {
      override async commit(roots: Iterable<TaggedObject>) {
        const committed = Array.from(roots);
        await super.commit(committed);
        if (committed.some(({ type }) => type === signedObjectSchema.link)) signingHead.resolve(await this.readHead());
      }
    })(new BlobsBackend(nodeMemoryDatabase()));
    const queryable = new TableQueryable(store, nodeMemoryDatabase());
    await recordSecretKey(store, alice);
    await hostOver(queryable).write(requestToSign(alice.identity, toBob));
    const rows = await readRows(new QueryableSnapshot(queryable, await signingHead.promise), messages);
    expect(rows.map(({ data }) => [data.from.link, data.to.link, data.body.link, data.at])).toEqual([
      [alice.identity.link, bob.identity.link, hello.link, 7],
    ]);
  });

  it("list no Message that no Signature the store holds signs", async () => {
    expect(await messagesIn(await queryableHolding(toBob))).toEqual([]);
  });

  it("list no Signature over an object that is not a Message", async () => {
    expect(await messagesIn(await queryableHolding(await signedBy(hello)))).toEqual([]);
  });

  it("list no Signature over a Message that does not verify, beside one that does", async () => {
    const [overHello, signedMessage] = [await signedBy(hello), await signedBy(toBob)];
    const retargetedSignature = encodeObject(signatures.schema, {
      identity: alice.identity.object,
      object: toBob,
      signature: overHello.signature,
    });
    const queryable = await queryableHolding(retargetedSignature, signedMessage);
    expect((await messagesIn(queryable)).map(({ message }) => message)).toEqual([signedMessage.link]);
  });

  it("list no Message whose to is not an Identity, beside one whose to is", async () => {
    const misfit = encodeObjectLinkingAnywhere(messageSchema, { to: bob.identity.key.object, body: hello, at: 7 });
    const [misfitMessage, message] = [await signedBy(misfit), await signedBy(toBob)];
    const queryable = await queryableHolding(misfitMessage, message);
    expect((await messagesIn(queryable)).map(({ message }) => message)).toEqual([message.link]);
  });

  it("list a Message to an Identity whose key is in a scheme that is not read here", async () => {
    const otherScheme = curveScheme("other-scheme", ed25519Curve, ed25519.message);
    const { identities, secretKeys } = loadIdentity([otherScheme]);
    const carol = identities.encode(secretKeys.encode(otherScheme, new Uint8Array(32).fill(3)).key);
    const signedMessage = await signedBy(messageOf(carol, hello, 7));
    const queryable = await queryableHolding(signedMessage);
    expect((await messagesIn(queryable)).map(({ message, to }) => [message, to])).toEqual([
      [signedMessage.link, carol.link],
    ]);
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
    return (await writeMessageFrom(from, to, body)).message;
  }

  const sendRequestOf = (root: Blob, to: Correspondent) =>
    encodeObject(send.requestSchema, { root, mailbox: to.mailbox });

  it("list a message that the store wrote as with none until the store sends it, and one that came in as with none", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const message = await write(alice, bob);
    expect(await messagesWithOutboundIn(alice.queryable)).toEqual([[message.link, undefined]]);

    await alice.host.perform(send.boundTo(alice.environment), sendRequestOf(message, bob));
    expect(await messagesWithOutboundIn(alice.queryable)).toEqual([[message.link, message.link]]);
    await receiveWhatWaits(bob);
    expect(await messagesWithOutboundIn(bob.queryable)).toEqual([[message.link, undefined]]);
  });

  it("list a message that came in as with none when the Outbound that its sender recorded came in too", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const message = await write(alice, bob);
    const { result } = await alice.host.perform(send.boundTo(alice.environment), sendRequestOf(message, bob));
    const outbound = await result.readLinkedBlob(result.data.outbound.link);
    await alice.host.perform(send.boundTo(alice.environment), sendRequestOf(outbound, bob));
    await receiveWhatWaits(bob);

    expect(
      new DataObject(await (await bob.queryable.store.readHead()).readObject(outbound.link), outboundSchema).data
        .bundle,
    ).toEqual(new LinkValue(message.link));
    expect(await messagesWithOutboundIn(bob.queryable)).toEqual([[message.link, undefined]]);
    expect(await messagesWithOutboundIn(alice.queryable)).toEqual([[message.link, message.link]]);
  });

  it("list a message that came in as with one once the store sends it on, to whichever mailbox", async () => {
    const { alice, bob, correspondents } = await aliceWithContactBob();
    const carol = await correspondents.join("Carol");
    await recordCardOf(carol, bob);
    const message = await write(alice, bob);
    await alice.host.perform(send.boundTo(alice.environment), sendRequestOf(message, bob));
    await receiveWhatWaits(bob);

    await bob.host.perform(send.boundTo(bob.environment), sendRequestOf(message, carol));
    await receiveWhatWaits(carol);
    expect(await messagesWithOutboundIn(bob.queryable)).toEqual([[message.link, message.link]]);
    expect(await messagesWithOutboundIn(carol.queryable)).toEqual([[message.link, undefined]]);
  });

  it("list a message as with none after a send of it that the mailbox turned back", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const message = await write(alice, bob);
    bob.queue.turnBack("gone");
    await expect(alice.host.perform(send.boundTo(alice.environment), sendRequestOf(message, bob))).rejects.toThrow(
      UndeliveredMessage,
    );
    expect(await messagesWithOutboundIn(alice.queryable)).toEqual([[message.link, undefined]]);
  });

  it("list once a message that the store sent twice, next to one that it wrote and did not send", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const sentMessage = await write(alice, bob, "hi Bob");
    await alice.host.perform(send.boundTo(alice.environment), sendRequestOf(sentMessage, bob));
    await alice.host.perform(send.boundTo(alice.environment), sendRequestOf(sentMessage, bob));
    const unsentMessage = await write(alice, bob, "lunch at noon?");
    expect(await messagesWithOutboundIn(alice.queryable)).toEqual([
      [sentMessage.link, sentMessage.link],
      [unsentMessage.link, undefined],
    ]);
  });
});
