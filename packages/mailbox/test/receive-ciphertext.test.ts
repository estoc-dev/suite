import { listedAction, receiveBundleFile } from "@estoc/app";
import { identitySchema } from "@estoc/identity";
import { Closure, DataObject, decodeBlob, encodeObject, LinkValue } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { ActionHost, inboundSchema } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { appListing, clientOf, emptyQueryable } from "../../app/test/fixtures.ts";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readHeldLinks, readRootLinks } from "../../query/test/links-read.ts";
import {
  MailboxKey,
  mailboxSchema,
  readMailbox,
  receiveCiphertext,
  sealBundle,
  sealedBundleSchema,
} from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { linksOf } from "./stored-post.ts";

const letter = encodeObject(schema("Note", { text: string() }), { text: "hello, Bob" });
const letterClosure = await Closure.readFrom(letter);
const alice = encodeObject(identitySchema, { key: decodeBlob(new TextEncoder().encode("the key of Alice")) });
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));

function openQueue() {
  const network = new MemoryNetwork();
  const queue = network.queue();
  const mailbox = queue.mailbox(bob.publicKey);
  const sendLetter = async () => {
    await (await readMailbox(mailbox, { transports: [network.transport] })).send(letterClosure);
    return queue.takeOne();
  };
  return { mailbox, sendLetter };
}

const encodeRequest = (mailbox: DataObject<typeof mailboxSchema>, ciphertext: Uint8Array) =>
  encodeObject(receiveCiphertext.requestSchema, { mailbox, ciphertext });

describe("Receive Ciphertext", () => {
  it("records an Inbound of the Sealed Bundle of the ciphertext and the mailbox, and nothing else", async () => {
    const queryable = emptyQueryable();
    const { mailbox, sendLetter } = openQueue();
    const ciphertext = await sendLetter();

    const { result, roots } = await new ActionHost(queryable, () => 1000).perform(
      receiveCiphertext,
      encodeRequest(mailbox, ciphertext),
    );
    expect(linksOf(roots)).toEqual([result.data.inbound.link]);
    expect(await readRootLinks(queryable)).toEqual([result.data.inbound.link]);

    const snapshot = await queryable.store.readHead();
    const inbound = new DataObject(await snapshot.readObject(result.data.inbound.link), inboundSchema);
    const sealedBundle = new DataObject(await inbound.readLinkedObject(inbound.data.object.link), sealedBundleSchema);
    expect(inbound.data).toEqual({ object: new LinkValue(sealedBundle.link) });
    expect(sealedBundle.data).toEqual({ mailbox: new LinkValue(mailbox.link), ciphertext });
    expect((await bob.open(sealedBundle.data.ciphertext)).root.link).toBe(letter.link);
  });

  it("holds the Sealed Bundle and the mailbox in the store, and leaves the letter and its schema out of it", async () => {
    const queryable = emptyQueryable();
    const { mailbox, sendLetter } = openQueue();
    const ciphertext = await sendLetter();
    await new ActionHost(queryable, () => 1000).perform(receiveCiphertext, encodeRequest(mailbox, ciphertext));

    const heldLinks = await readHeldLinks(queryable);
    expect(heldLinks).toEqual(
      expect.arrayContaining([encodeObject(sealedBundleSchema, { mailbox, ciphertext }).link, mailbox.link]),
    );
    expect(heldLinks).not.toContain(letter.link);
    expect(heldLinks).not.toContain(letter.schema.link);
  });

  it("records one Inbound of a ciphertext that is taken twice at a mailbox, and another where it is taken at another mailbox", async () => {
    const queryable = emptyQueryable();
    const { mailbox, sendLetter } = openQueue();
    const ciphertext = await sendLetter();
    let now = 1000;
    const host = new ActionHost(queryable, () => now++);

    const { result: first } = await host.perform(receiveCiphertext, encodeRequest(mailbox, ciphertext));
    const { result: second } = await host.perform(receiveCiphertext, encodeRequest(mailbox, ciphertext));
    expect(second.data.inbound).toEqual(first.data.inbound);
    expect(await readRootLinks(queryable)).toEqual([first.data.inbound.link]);

    const { result: other } = await host.perform(receiveCiphertext, encodeRequest(openQueue().mailbox, ciphertext));
    expect(await readRootLinks(queryable)).toEqual([first.data.inbound.link, other.data.inbound.link].sort());
  });

  it("records a ciphertext that no key opens", async () => {
    const queryable = emptyQueryable();
    const ciphertext = new Uint8Array([1, 2, 3]);
    const { result } = await new ActionHost(queryable, () => 1000).perform(
      receiveCiphertext,
      encodeRequest(openQueue().mailbox, ciphertext),
    );
    expect(await readRootLinks(queryable)).toEqual([result.data.inbound.link]);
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
    const queryable = emptyQueryable();
    const sealedBundle = await sealBundle(letterClosure, openQueue().mailbox);
    const file = await clientOf(emptyQueryable()).bundleFileOf(sealedBundle);

    const { result } = await clientOf(queryable, appListing([], [listedAction(receiveBundleFile)])).perform(
      receiveBundleFile,
      { file, from: alice },
    );
    const inbound = new DataObject(await result.readLinkedObject(result.data.inbound.link), inboundSchema);
    expect(inbound.data).toEqual({ from: new LinkValue(alice.link), object: new LinkValue(sealedBundle.link) });
    expect(await readRootLinks(queryable)).toEqual([inbound.link]);
    expect(await readHeldLinks(queryable)).not.toContain(letter.link);
  });

  it("has the Inbound of its ciphertext that is taken at its mailbox where no one is named as handing it over, and another where Alice is", async () => {
    const queryable = emptyQueryable();
    const { mailbox } = openQueue();
    const sealedBundle = await sealBundle(letterClosure, mailbox);
    const file = await clientOf(emptyQueryable()).bundleFileOf(sealedBundle);
    const client = clientOf(
      queryable,
      appListing([], [listedAction(receiveBundleFile), listedAction(receiveCiphertext)]),
    );

    const { ciphertext } = sealedBundle.data;
    const atMailbox = (await client.perform(receiveCiphertext, { mailbox, ciphertext })).result.data.inbound.link;
    const fromNoOneNamed = (await client.perform(receiveBundleFile, { file })).result.data.inbound.link;
    expect(fromNoOneNamed).toBe(atMailbox);

    const fromAlice = (await client.perform(receiveBundleFile, { file, from: alice })).result.data.inbound.link;
    expect(await readRootLinks(queryable)).toEqual([atMailbox, fromAlice].sort());
    const snapshot = await queryable.store.readHead();
    for (const link of [atMailbox, fromAlice]) {
      const inbound = new DataObject(await snapshot.readObject(link), inboundSchema);
      expect(inbound.data.object.link).toBe(sealedBundle.link);
    }
  });

  it("opens with the key of its mailbox to a bundle of the closure that was sealed", async () => {
    const sealedBundle = await sealBundle(letterClosure, openQueue().mailbox);
    const bundle = await bob.open(sealedBundle.data.ciphertext);
    expect(bundle.root.link).toBe(letter.link);
    expect(new Set(bundle.blobs.map(({ link }) => link))).toEqual(new Set(letterClosure.blobs.keys()));
  });
});
