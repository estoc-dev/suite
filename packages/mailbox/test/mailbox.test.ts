import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { Blob, encodeObject, type Link, LinkValue } from "@estoc/object";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { DeserializeError } from "@hpke/core";
import { describe, expect, it } from "vitest";
import { MailboxKey, MailboxPublicKey, mailboxAt, mailboxSchema, UndeliveredMessage } from "../src/index.ts";
import { decodeTransport, Mailbox } from "../src/mailbox.ts";
import { type MailboxBundle, mailboxBundle } from "./mailbox-bundle.ts";
import { MemoryNetwork } from "./memory-network.ts";

const { identities, signatures, publish } = identityKit;

const network = new MemoryNetwork();
const options = { transports: [network.transport] };
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));
const alice = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const note = schema("Note", { text: string() });
const otherTransportSchema = schema("Other transport", { place: string() });
const otherTransport = encodeObject(otherTransportSchema, { place: "elsewhere" });
const hello = encodeObject(note, { text: "hello, Bob" });
const signature = await signatures.sign(hello, alice, await publish(alice, { at: 0 }));
const mailboxIn = (bundle: MailboxBundle) => mailboxAt(bundle.link, bundle, options);

describe("a mailbox", () => {
  it("carries a bundle to the queue it names, sealed so that its key opens it", async () => {
    const queue = network.queue();
    await (await mailboxIn(queue.mailbox(bob.publicKey))).send(signature.link, [...signature.blobs, hello]);
    const bundle = await bob.open(queue.takeOne());
    expect(bundle.link).toBe(signature.link);
    expect(bundle.get(hello.link)).toMatchObject({ bytes: hello.bytes });
    expect((await signatures.read(bundle.link, bundle)).signedIdentity.identity).toEqual(
      identities.encode(alice.publicKey, { at: 0 }),
    );
  });

  it("seals bundles whose files have the same sizes to the same length, whatever the files hold", async () => {
    const queue = network.queue();
    const mailbox = await mailboxIn(queue.mailbox(bob.publicKey));
    await mailbox.send(hello.link, [hello, new Blob(new Uint8Array(4096))]);
    const repeating = queue.takeOne();
    await mailbox.send(hello.link, [hello, new Blob(crypto.getRandomValues(new Uint8Array(4096)))]);
    const random = queue.takeOne();
    expect(repeating.length).toBe(random.length);
  });

  it("refuses to send a root that is not an object, and sends nothing", async () => {
    const queue = network.queue();
    const mailbox = await mailboxIn(queue.mailbox(bob.publicKey));
    const text = new Blob(new TextEncoder().encode("hello, Bob"));
    await expect(mailbox.send(text.link, [text])).rejects.toThrow(/the root of a bundle is an object/);
    expect(queue.take()).toEqual([]);
  });

  it("refuses to send blobs that hold a Secret, and sends nothing", async () => {
    const queue = network.queue();
    const mailbox = await mailboxIn(queue.mailbox(bob.publicKey));
    const keySchema = schema("Key", { secret: link() });
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32) });
    const key = encodeObject(keySchema, { secret: new LinkValue(secret.link) });
    await expect(mailbox.send(key.link, [key, secret])).rejects.toThrow(
      `${secret.link} is a Secret, which is not sent`,
    );
    expect(queue.take()).toEqual([]);
  });

  it("is refused when its object holds another key than it is given", async () => {
    const { transport } = network.queue();
    const object = encodeObject(mailboxSchema, { key: bob.publicKey, transport: new LinkValue(transport.link) });
    const other = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(3));
    const key = await MailboxPublicKey.decode(other.publicKey);
    expect(() => new Mailbox(object, key, transport, network.transport)).toThrow(
      `${object.link} holds another key than it is given`,
    );
  });

  it("is refused when its object does not link to the transport object it is given", async () => {
    const { transport } = network.queue();
    const object = encodeObject(mailboxSchema, { key: bob.publicKey, transport: new LinkValue(transport.link) });
    const key = await MailboxPublicKey.decode(bob.publicKey);
    const other = network.queue().transport;
    expect(() => new Mailbox(object, key, other, network.transport)).toThrow(
      `${object.link} does not link to ${other.link} as its transport`,
    );
  });
});

const readerOf = (...blobs: Blob[]) => {
  const byLink = new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
  return { get: (link: Link<unknown>) => byLink.get(link) };
};

describe("a mailbox at a link", () => {
  const transport = network.queue().transport;

  it("holds the object at the link, and has as blobs it, its transport object and the closures of their schemas, each once, its object first", async () => {
    const bundle = mailboxBundle(bob.publicKey, transport);
    const mailbox = await mailboxIn(bundle);
    expect(mailbox.link).toBe(bundle.link);
    expect(mailbox.object.data).toEqual({ key: bob.publicKey, transport: new LinkValue(transport.link) });
    const links = mailbox.blobs.map(({ link }) => link);
    const closure = [mailbox.object, ...mailboxSchema.blobs, transport, ...transport.schema.blobs];
    expect(links[0]).toBe(bundle.link);
    expect(links.toSorted()).toEqual([...new Set(closure.map(({ link }) => link))].toSorted());
  });

  it("is refused when the reader does not hold it", async () => {
    const { link } = mailboxBundle(bob.publicKey, transport);
    await expect(mailboxAt(link, readerOf(), options)).rejects.toThrow(`no blob is given for ${link}`);
  });

  it("is refused when it is not a Mailbox", async () => {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: a link read from data can name an object that is no Mailbox.
    await expect(mailboxAt(hello.link as Link<never>, readerOf(hello), options)).rejects.toThrow(/is written to/);
  });

  it.each([31, 33])("is refused when its key is %i bytes", async (length) => {
    const mailbox = encodeObject(mailboxSchema, {
      key: new Uint8Array(length),
      transport: new LinkValue(transport.link),
    });
    await expect(mailboxAt(mailbox.link, readerOf(mailbox, transport), options)).rejects.toThrow(DeserializeError);
  });

  it("is refused when the reader does not hold its transport object", async () => {
    const mailbox = encodeObject(mailboxSchema, { key: bob.publicKey, transport: new LinkValue(transport.link) });
    await expect(mailboxAt(mailbox.link, readerOf(mailbox), options)).rejects.toThrow(
      `no blob is given for ${transport.link}`,
    );
  });

  it.each<[string, () => MailboxBundle]>([
    ["no transport given takes its transport object", () => mailboxBundle(bob.publicKey, otherTransport)],
    ["its transport has no route to it", () => new MemoryNetwork().queue().mailbox(bob.publicKey)],
  ])("is refused as undelivered to a mailbox that is gone when %s", async (_, mailbox) => {
    const making = mailboxIn(mailbox());
    await expect(making).rejects.toThrow(UndeliveredMessage);
    await expect(making).rejects.toMatchObject({ kind: "gone" });
  });
});

describe("a transport object that no transport given takes", () => {
  it("is decoded to its descriptor, and to no transport", () => {
    expect(decodeTransport(otherTransport, options.transports)).toEqual({
      descriptor: otherTransportSchema.link,
      transport: undefined,
    });
  });
});
