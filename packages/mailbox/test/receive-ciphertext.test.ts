import { listedAction, receiveBundleFile } from "@estoc/app";
import { encodeBundle } from "@estoc/bundle";
import { identitySchema } from "@estoc/identity";
import { Closure, DataObject, decodeBlob, encodeObject, LinkValue, type TaggedObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { ActionHost, inboundSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { appListing, clientOf, emptyQueryable, image, note, noteBlobs } from "../../app/test/fixtures.ts";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readHeldLinks, readLinks, readRootLinks } from "../../query/test/links-read.ts";
import {
  MailboxKey,
  mailboxSchema,
  objectsOpenedAt,
  openedBundleSchema,
  receiveCiphertext,
  sealBundle,
  sealedBundleSchema,
} from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { sealBytes } from "./sealed-bytes.ts";
import { linksOf, StoredPost } from "./stored-post.ts";

const letter = encodeObject(schema("Note", { text: string() }), { text: "hello, Bob" });
const alice = encodeObject(identitySchema, { key: decodeBlob(new TextEncoder().encode("the key of Alice")) });

type Mailbox = DataObject<typeof mailboxSchema>;

const seal = async (object: TaggedObject, mailbox: Mailbox) => sealBundle(await Closure.readFrom(object), mailbox);

const sealCiphertext = async (object: TaggedObject, mailbox: Mailbox) => (await seal(object, mailbox)).data.ciphertext;

const sealCiphertextLeavingOutImage = ({ data: { key } }: Mailbox) =>
  sealBytes(
    key,
    encodeBundle(
      note.link,
      noteBlobs.filter(({ link }) => link !== image.link),
    ),
  );

async function openReceiver() {
  const network = new MemoryNetwork();
  const queryable = emptyQueryable();
  let now = 1000;
  const host = new ActionHost(queryable, () => now++);
  const post = new StoredPost(host, { transports: [network.transport] });
  const openMailbox = async () =>
    (await post.openInbox(await MailboxKey.generate(), network.queue().transport)).mailbox;
  return {
    queryable,
    openMailbox,
    mailbox: await openMailbox(),
    receive: (mailbox: Mailbox, ciphertext: Uint8Array) =>
      host.perform(receiveCiphertext, encodeObject(receiveCiphertext.requestSchema, { mailbox, ciphertext })),
  };
}

type Receiver = Awaited<ReturnType<typeof openReceiver>>;

describe("Receive Ciphertext", () => {
  it("records an Inbound of the Sealed Bundle of the ciphertext and the mailbox, and the Opened Bundle of that, and nothing else", async () => {
    const { queryable, mailbox, receive } = await openReceiver();
    const ciphertext = await sealCiphertext(letter, mailbox);
    const rootLinksBefore = await readRootLinks(queryable);

    const { result, roots } = await receive(mailbox, ciphertext);
    const { inbound, openedBundle } = result.data;
    assert.exists(openedBundle);
    expect(linksOf(roots)).toEqual([inbound.link, openedBundle.link]);
    expect(await readRootLinks(queryable)).toEqual([...rootLinksBefore, inbound.link, openedBundle.link].sort());

    const snapshot = await queryable.store.readHead();
    const sealedBundle = encodeObject(sealedBundleSchema, { mailbox, ciphertext });
    expect(new DataObject(await snapshot.readObject(inbound.link), inboundSchema).data).toEqual({
      object: new LinkValue(sealedBundle.link),
    });
    expect(new DataObject(await snapshot.readObject(openedBundle.link), openedBundleSchema).data).toEqual({
      sealedBundle: new LinkValue(sealedBundle.link),
      object: new LinkValue(letter.link),
    });
  });

  it("records nothing more of a ciphertext that it has already opened", async () => {
    const { queryable, mailbox, receive } = await openReceiver();
    const ciphertext = await sealCiphertext(letter, mailbox);
    const { result: first } = await receive(mailbox, ciphertext);
    const rootLinksBefore = await readRootLinks(queryable);

    const { result: second } = await receive(mailbox, ciphertext);
    expect(second.data).toEqual(first.data);
    expect(await readRootLinks(queryable)).toEqual(rootLinksBefore);
  });

  it("records an Opened Bundle of a bundle that leaves out a blob that the store holds", async () => {
    const { queryable, mailbox, receive } = await openReceiver();
    await queryable.store.commit({ roots: [note], at: 0 });
    const { result } = await receive(mailbox, await sealCiphertextLeavingOutImage(mailbox));
    assert.exists(result.data.openedBundle);
    expect(await readLinks(queryable, objectsOpenedAt(mailbox.link))).toEqual([note.link]);
  });

  it("leaves closed a Sealed Bundle that the ciphertext opens to", async () => {
    const { queryable, mailbox, openMailbox, receive } = await openReceiver();
    const innerMailbox = await openMailbox();
    const inner = await seal(letter, innerMailbox);
    await receive(mailbox, await sealCiphertext(inner, mailbox));
    expect(await readLinks(queryable, objectsOpenedAt(mailbox.link))).toEqual([inner.link]);
    expect(await readLinks(queryable, objectsOpenedAt(innerMailbox.link))).toEqual([]);
  });

  async function expectOnlyInboundRecorded({ queryable, receive }: Receiver, mailbox: Mailbox, ciphertext: Uint8Array) {
    const rootLinksBefore = await readRootLinks(queryable);
    const { result, roots } = await receive(mailbox, ciphertext);
    const { inbound, ...others } = result.data;
    expect(others).toEqual({});
    expect(linksOf(roots)).toEqual([inbound.link]);
    expect(await readRootLinks(queryable)).toEqual([...rootLinksBefore, inbound.link].sort());
    const heldLinks = await readHeldLinks(queryable);
    expect(heldLinks).toContain(encodeObject(sealedBundleSchema, { mailbox, ciphertext }).link);
    for (const object of [letter, note]) expect(heldLinks).not.toContain(object.link);
  }

  it("records the Inbound alone where the key of the mailbox does not open the ciphertext, though the key of another mailbox does", async () => {
    const receiver = await openReceiver();
    const ciphertext = await sealCiphertext(letter, await receiver.openMailbox());
    await expectOnlyInboundRecorded(receiver, receiver.mailbox, ciphertext);
  });

  it("records the Inbound alone where the store has no Mailbox Key of the mailbox", async () => {
    const { mailbox } = await openReceiver();
    await expectOnlyInboundRecorded(await openReceiver(), mailbox, await sealCiphertext(letter, mailbox));
  });

  it("records the Inbound alone where the bundle leaves out a blob that the store does not hold", async () => {
    const receiver = await openReceiver();
    const { mailbox } = receiver;
    await expectOnlyInboundRecorded(receiver, mailbox, await sealCiphertextLeavingOutImage(mailbox));
  });

  it("fails for a request whose mailbox is not a Mailbox, and records nothing", async () => {
    const queryable = emptyQueryable();
    const request = encodeObjectLinkingAnywhere(receiveCiphertext.requestSchema, {
      mailbox: letter,
      ciphertext: new Uint8Array([1, 2, 3]),
    });
    await expect(new ActionHost(queryable, () => 1000).perform(receiveCiphertext, request)).rejects.toThrow(
      mailboxSchema.link,
    );
    expect(await readRootLinks(queryable)).toEqual([]);
  });
});

describe("a Sealed Bundle that is handed over as a file", () => {
  it("is taken in as any other object, with an Inbound that links to it and is from Alice, and leaves the letter out of the store", async () => {
    const { queryable, mailbox } = await openReceiver();
    const rootLinksBefore = await readRootLinks(queryable);
    const sealedBundle = await seal(letter, mailbox);
    const file = await clientOf(emptyQueryable()).bundleFileOf(sealedBundle);

    const { result } = await clientOf(queryable, appListing([], [listedAction(receiveBundleFile)])).perform(
      receiveBundleFile,
      { file, from: alice },
    );
    const inbound = new DataObject(await result.readLinkedObject(result.data.inbound.link), inboundSchema);
    expect(inbound.data).toEqual({ from: new LinkValue(alice.link), object: new LinkValue(sealedBundle.link) });
    expect(await readRootLinks(queryable)).toEqual([...rootLinksBefore, inbound.link].sort());
    expect(await readHeldLinks(queryable)).not.toContain(letter.link);
  });

  it("shares the Inbound of its ciphertext taken at its mailbox unless the receiver names who handed it over", async () => {
    const { queryable, mailbox, receive } = await openReceiver();
    const sealedBundle = await seal(letter, mailbox);
    const file = await clientOf(emptyQueryable()).bundleFileOf(sealedBundle);
    const client = clientOf(queryable, appListing([], [listedAction(receiveBundleFile)]));

    const atMailbox = (await receive(mailbox, sealedBundle.data.ciphertext)).result.data.inbound.link;
    const rootLinksBefore = await readRootLinks(queryable);
    const fromNoOneNamed = (await client.perform(receiveBundleFile, { file })).result.data.inbound.link;
    expect(fromNoOneNamed).toBe(atMailbox);
    expect(await readRootLinks(queryable)).toEqual(rootLinksBefore);

    const fromAlice = (await client.perform(receiveBundleFile, { file, from: alice })).result.data.inbound.link;
    expect(await readRootLinks(queryable)).toEqual([...rootLinksBefore, fromAlice].sort());
    const inbound = new DataObject(await (await queryable.store.readHead()).readObject(fromAlice), inboundSchema);
    expect(inbound.data.object.link).toBe(sealedBundle.link);
  });
});

describe("sealBundle", () => {
  it("gives a Sealed Bundle that opens with the key of its mailbox to a bundle of the closure that was sealed", async () => {
    const bob = await MailboxKey.generate();
    const sealedBundle = await seal(letter, new MemoryNetwork().queue().mailbox(bob.publicKey));
    const bundle = await bob.open(sealedBundle.data.ciphertext);
    expect(bundle.root.link).toBe(letter.link);
    expect(new Set(bundle.blobs.map(({ link }) => link))).toEqual(
      new Set((await Closure.readFrom(letter)).blobs.keys()),
    );
  });
});
