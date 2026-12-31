import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import {
  Closure,
  DataObject,
  DecodedObject,
  decodeBlob,
  emptyScope,
  encodeObject,
  ObjectValue,
  objectFormat,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { publish } from "../../identity/test/fixtures.ts";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { MailboxKey, MailboxPublicKey, mailboxSchema, readMailbox, UndeliveredMessage } from "../src/index.ts";
import { decodeTransport, Mailbox } from "../src/mailbox.ts";
import { MemoryNetwork, type Queue, transportSchema } from "./memory-network.ts";

const { identities, signatures } = identityKit;

const network = new MemoryNetwork();
const options = { transports: [network.transport] };
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));
const alice = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const note = schema("Note", { text: string() });
const otherTransportSchema = schema("Other transport", { place: string() });
const otherTransport = encodeObject(otherTransportSchema, { place: "elsewhere" });
const misfitTransport = new TaggedObject(
  new DecodedObject(objectFormat.encode(new ObjectValue(transportSchema.link, { place: "elsewhere" }))),
  await emptyScope.readExtended([transportSchema, schemaRoot]),
);
const hello = encodeObject(note, { text: "hello, Bob" });
const signature = await signatures.sign(hello, alice, await publish(alice, { at: 0 }));
const mailboxWith = (transport: DataObject, key = bob.publicKey) => encodeObject(mailboxSchema, { key, transport });
const mailboxTo = (queue: Queue) => readMailbox(queue.mailbox(bob.publicKey), options);

describe("a mailbox", () => {
  it("carries a bundle of an object to the queue it names, sealed so that its key opens it", async () => {
    const queue = network.queue();
    await (await mailboxTo(queue)).send(await Closure.readFrom(signature.object));
    const bundle = await bob.open(queue.takeOne());
    expect(bundle.root.link).toBe(signature.link);
    expect(bundle.blobs.find(({ link }) => link === hello.link)).toMatchObject({ bytes: hello.bytes });
    expect((await signatures.read(new Closure(bundle.root, bundle.blobs).root)).signedIdentity.identity).toEqual(
      identities.encode(alice.publicKey, { at: 0 }),
    );
  });

  it("seals bundles whose files have the same sizes to the same length, whatever the files hold", async () => {
    const queue = network.queue();
    const mailbox = await mailboxTo(queue);
    const pointer = schema("Pointer", { file: link() });
    await mailbox.send(await Closure.readFrom(encodeObject(pointer, { file: decodeBlob(new Uint8Array(4096)) })));
    const repeating = queue.takeOne();
    const randomBytes = crypto.getRandomValues(new Uint8Array(4096));
    await mailbox.send(await Closure.readFrom(encodeObject(pointer, { file: decodeBlob(randomBytes) })));
    const random = queue.takeOne();
    expect(repeating.length).toBe(random.length);
  });

  it("refuses to send an object whose closure holds a Secret, and sends nothing", async () => {
    const queue = network.queue();
    const mailbox = await mailboxTo(queue);
    const keySchema = schema("Key", { secret: link() });
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32) });
    const key = encodeObject(keySchema, { secret });
    await expect(mailbox.send(await Closure.readFrom(key))).rejects.toThrow(
      `${secret.link} is a Secret, which is not sent`,
    );
    expect(queue.take()).toEqual([]);
  });

  it("is refused when its object holds another key than it is given", async () => {
    const { transport } = network.queue();
    const object = encodeObject(mailboxSchema, { key: bob.publicKey, transport });
    const other = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(3));
    const key = await MailboxPublicKey.decode(other.publicKey);
    expect(() => new Mailbox(object, key, transport, network.transport)).toThrow(
      `${object.link} holds another key than it is given`,
    );
  });

  it("is refused when its object does not link to the transport object it is given", async () => {
    const { transport } = network.queue();
    const object = encodeObject(mailboxSchema, { key: bob.publicKey, transport });
    const key = await MailboxPublicKey.decode(bob.publicKey);
    const other = network.queue().transport;
    expect(() => new Mailbox(object, key, other, network.transport)).toThrow(
      `${object.link} does not link to ${other.link} as its transport`,
    );
  });
});

describe("a mailbox read of an object", () => {
  const transport = network.queue().transport;

  it("holds the object", async () => {
    const object = mailboxWith(transport);
    expect((await readMailbox(object, options)).object).toBe(object);
  });

  it.each<[string, () => DataObject<typeof mailboxSchema>]>([
    ["no transport given takes its transport object", () => mailboxWith(otherTransport)],
    ["its transport has no route to it", () => new MemoryNetwork().queue().mailbox(bob.publicKey)],
    ["its key is a byte short", () => mailboxWith(transport, new Uint8Array(31))],
    ["its key is a byte long", () => mailboxWith(transport, new Uint8Array(33))],
    [
      "its transport object does not fit the schema it is written to",
      () =>
        new DataObject(
          encodeObjectLinkingAnywhere(mailboxSchema, { key: bob.publicKey, transport: misfitTransport }),
          mailboxSchema,
        ),
    ],
  ])("is refused as undelivered to a mailbox that is gone when %s", async (_, mailbox) => {
    const making = readMailbox(mailbox(), options);
    await expect(making).rejects.toThrow(UndeliveredMessage);
    await expect(making).rejects.toMatchObject({ kind: "gone" });
  });
});

describe("a transport object that no transport given takes", () => {
  it("is decoded to its type, and to no transport", () => {
    expect(decodeTransport(otherTransport, options.transports)).toEqual({
      type: otherTransportSchema.link,
      transport: undefined,
    });
  });
});
