import type { Bundle } from "@estoc/bundle";
import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import {
  AbsentLinkedBlob,
  type Blob,
  Closure,
  DataObject,
  emptyScope,
  encodeObject,
  type Link,
  LinkValue,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { describe, expect, expectTypeOf, it } from "vitest";
import { readClosureBlobs } from "../../identity/test/fixtures.ts";
import { httpTransport } from "../src/http.ts";
import {
  MailboxKey,
  mailboxKeySchema,
  mailboxSchema,
  outboundSchema,
  type Post,
  readMailbox,
  type Transport,
  UndeliveredMessage,
} from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { recordedIn } from "./recorded.ts";
import { hostAt, receiveAt, StoredPost } from "./stored-post.ts";

const { signatures } = identityKit;
const note = schema("Note", { text: string() });
const alice = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const hello = encodeObject(note, { text: "hello, Bob" });
const signature = await signatures.sign(hello, alice);
const signatureBlobs = await readClosureBlobs(signature.object);
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));

async function postAt(
  network: MemoryNetwork,
  queryable = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase()),
) {
  let now = 1000;
  const host = new ActionHost(queryable, () => now++);
  return { queryable, host, post: new StoredPost(host, { transports: [network.transport] }) };
}

async function prepareSender(network: MemoryNetwork, backend = new BlobsBackend(nodeMemoryDatabase())) {
  const sender = await postAt(network, new TableQueryable(new Store(backend), nodeMemoryDatabase()));
  const queue = network.queue();
  return { ...sender, queue, mailbox: queue.mailbox(bob.publicKey) };
}

const closureRootOf = (bundle: Bundle) => new Closure(bundle.root, bundle.blobs).root;

async function openReceiver(network: MemoryNetwork) {
  const receiver = await postAt(network);
  const queue = network.queue();
  const key = await MailboxKey.generate();
  return { ...receiver, queue, key, ...(await receiver.post.openInbox(key, queue.transport)) };
}

describe("an outbox that an action host commits for", () => {
  it("sends the closure of an object, and records that it went out once the transport takes it", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);

    const outbox = await post.outbox(mailbox);
    expect(outbox.mailbox).toBe(mailbox.link);
    const outbound = await outbox.send(signature.object);
    expect(await recordedIn(queryable)).toEqual([outbound.link]);
    expect(
      new DataObject(await (await queryable.store.readHead()).readObject(outbound.link), outboundSchema).data,
    ).toEqual({
      bundle: new LinkValue(signature.link),
      mailbox: new LinkValue(mailbox.link),
      at: 1000,
    });

    const bundle = await bob.open(queue.takeOne());
    expect(bundle.root.link).toBe(signature.link);
    expect(new Set(bundle.blobs.map(({ link }) => link))).toEqual(new Set(signatureBlobs.map(({ link }) => link)));
  });

  it("holds the object it sent and the mailbox it sent to, though the store held neither before", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, mailbox } = await prepareSender(network);
    expect(await queryable.store.get(signature.link)).toBeUndefined();

    await (await post.outbox(mailbox)).send(signature.object);
    for (const sentObject of [signature.object, mailbox])
      expect(
        new Set(
          (await Closure.readFrom(await (await queryable.store.readHead()).readObject(sentObject.link))).blobs.keys(),
        ),
      ).toEqual(new Set((await Closure.readFrom(sentObject)).blobs.keys()));
  });

  it("sends a bundle that came in at another mailbox as it came, though someone else wrote it", async () => {
    const network = new MemoryNetwork();
    const atBob = await openReceiver(network);
    await (await readMailbox(atBob.mailbox, { transports: [network.transport] })).send(
      await Closure.readFrom(signature.object),
    );
    await receiveAt(atBob.host, atBob.mailbox, atBob.queue.takeOne());

    const carol = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(3));
    const queue = network.queue();
    const outbox = await atBob.post.outbox(queue.mailbox(carol.publicKey));
    const snapshot = await atBob.queryable.store.readHead();
    await outbox.send(await snapshot.readObject(signature.link));
    const bundle = await carol.open(queue.takeOne());
    expect(bundle.root.link).toBe(signature.link);
    expect((await signatures.read(closureRootOf(bundle))).signedObject).toBe(hello.link);
  });

  it("records what it sent of an object read of another store", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    const source = new Store(new BlobsBackend(nodeMemoryDatabase()));
    await source.commit({ roots: [signature.object], at: 0 });

    const root = await (await source.readHead()).readObject(signature.link);
    const outbound = await (await post.outbox(mailbox)).send(root);
    expect((await signatures.read(closureRootOf(await bob.open(queue.takeOne())))).signedObject).toBe(hello.link);
    expect(await recordedIn(queryable)).toEqual([outbound.link]);
    const snapshot = await queryable.store.readHead();
    expect(
      new Set((await Closure.readFrom(await snapshot.readObject(outbound.data.bundle.link))).blobs.keys()),
    ).toEqual(new Set(signatureBlobs.map(({ link }) => link)));
  });

  it("records the mailbox it was made for, though the store that the mailbox was read of is closed since", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    const sourceBackend = new BlobsBackend(nodeMemoryDatabase());
    const source = new Store(sourceBackend);
    await source.commit({ roots: [mailbox], at: 0 });
    const heldMailbox = new DataObject(new TaggedObject(mailbox, (await source.readHead()).scope), mailboxSchema);

    const outbox = await post.outbox(heldMailbox);
    sourceBackend.close();
    const outbound = await outbox.send(signature.object);
    expect((await bob.open(queue.takeOne())).root.link).toBe(signature.link);
    expect(await recordedIn(queryable)).toEqual([outbound.link]);
    const snapshot = await queryable.store.readHead();
    expect(new Set((await Closure.readFrom(await snapshot.readObject(mailbox.link))).blobs.keys())).toEqual(
      new Set((await Closure.readFrom(mailbox)).blobs.keys()),
    );
  });

  it("is not made for a mailbox whose closure is not read, though its transport takes it, and sends and records nothing", async () => {
    const network = new MemoryNetwork();
    const queue = network.queue();
    const registration = encodeObject(note, { text: "registered" });
    const registeredSchema = schema("Registered queue", { registration: link() });
    const registeredTransport: Transport<typeof registeredSchema> = {
      schema: registeredSchema,
      routeTo: () => network.transport.routeTo({ name: queue.name }),
    };
    const scope = await emptyScope.readExtended([registeredSchema, schemaRoot]);
    const transport = new DataObject(
      new TaggedObject(encodeObject(registeredSchema, { registration }), scope),
      registeredSchema,
    );
    const mailbox = encodeObject(mailboxSchema, { key: bob.publicKey, transport });
    const queryable = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
    const post = new StoredPost(hostAt(queryable, 1000), { transports: [registeredTransport] });

    await expect(post.outbox(mailbox)).rejects.toThrow(new AbsentLinkedBlob(transport.link, registration.link));
    expect(queue.take()).toEqual([]);
    expect(await recordedIn(queryable)).toEqual([]);
  });

  it("records nothing when the transport cannot hand on what it sends, and rejects as the transport does", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    queue.turnBack("gone");
    const before = await recordedIn(queryable);

    const sending = (await post.outbox(mailbox)).send(signature.object);
    await expect(sending).rejects.toThrow(UndeliveredMessage);
    await expect(sending).rejects.toMatchObject({ kind: "gone" });
    expect(await recordedIn(queryable)).toEqual(before);
  });

  it("is not made for a mailbox that the transport has no route to, and rejects as the transport does", async () => {
    const network = new MemoryNetwork();
    const { post } = await prepareSender(network);
    const making = post.outbox(new MemoryNetwork().queue().mailbox(bob.publicKey));
    await expect(making).rejects.toThrow(UndeliveredMessage);
    await expect(making).rejects.toMatchObject({ kind: "gone" });
  });

  it("refuses an object read of the store when the store no longer gives a blob of its closure, and sends and records nothing", async () => {
    let lostLink: Link<unknown> | undefined;
    const backend = new (class extends BlobsBackend {
      override get(link: Link<unknown>): Promise<Blob | undefined> {
        return link === lostLink ? Promise.resolve(undefined) : super.get(link);
      }
    })(nodeMemoryDatabase());
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network, backend);
    await queryable.store.commit({ roots: [signature.object], at: 0 });
    const outbox = await post.outbox(mailbox);
    const snapshot = await queryable.store.readHead();
    const heldSignature = await snapshot.readObject(signature.link);
    const before = await recordedIn(queryable);

    lostLink = hello.link;
    await expect(outbox.send(heldSignature)).rejects.toThrow(`no blob is given for ${hello.link}`);
    expect(queue.take()).toEqual([]);
    expect(await recordedIn(queryable)).toEqual(before);
  });

  it("refuses an object whose closure holds a Secret, and sends and records nothing", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    const keySchema = schema("Key", { secret: link() });
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32) });
    const key = encodeObject(keySchema, { secret });
    const outbox = await post.outbox(mailbox);
    const before = await recordedIn(queryable);

    await expect(outbox.send(key)).rejects.toThrow(`${secret.link} is a Secret, which is not sent`);
    expect(queue.take()).toEqual([]);
    expect(await recordedIn(queryable)).toEqual(before);
  });
});

describe("an inbox that an action host commits for", () => {
  it("is opened at a mailbox of the key and the transport object given, which the store holds and records, with a record of its Mailbox Key and the Secret that links to", async () => {
    const network = new MemoryNetwork();
    const { queryable, queue, key, mailbox, mailboxKey } = await openReceiver(network);
    expect(await recordedIn(queryable)).toEqual([mailboxKey.link, mailbox.link].sort());

    const snapshot = await queryable.store.readHead();
    const { data } = new DataObject(await snapshot.readObject(mailboxKey.link), mailboxKeySchema);
    expect(data.mailbox.link).toBe(mailbox.link);
    const heldMailbox = new DataObject(await snapshot.readObject(mailbox.link), mailboxSchema);
    const secret = await snapshot.readObject(data.secret.link);
    expect(secret.bytes).toEqual(key.secret.bytes);
    expect(heldMailbox.data).toEqual({ key: key.publicKey, transport: new LinkValue(queue.transport.link) });
    expect(await queryable.store.get(queue.transport.link)).toMatchObject({ bytes: queue.transport.bytes });
  });

  it("records its Mailbox Key and its mailbox in one batch", async () => {
    const network = new MemoryNetwork();
    let writesLeft = 1;
    const backend = new (class extends BlobsBackend {
      override put(...given: Parameters<BlobsBackend["put"]>): Promise<void> {
        return writesLeft-- > 0 ? super.put(...given) : Promise.reject(new Error("the disk is full"));
      }
    })(nodeMemoryDatabase());
    const { queryable, post } = await postAt(network, new TableQueryable(new Store(backend), nodeMemoryDatabase()));

    const { mailbox, mailboxKey } = await post.openInbox(await MailboxKey.generate(), network.queue().transport);
    expect(await recordedIn(queryable)).toEqual([mailboxKey.link, mailbox.link].sort());
  });

  it("is opened at a transport object read of another store, in a store that holds nothing of it, which comes to hold its closure", async () => {
    const elsewhere = new Store(new BlobsBackend(nodeMemoryDatabase()));
    const writtenTransport = encodeObject(httpTransport.schema, { url: "https://mail.example/inbox" });
    await elsewhere.commit({ roots: [writtenTransport], at: 0 });
    const transport = await (await elsewhere.readHead()).readObject(writtenTransport.link);
    const queryable = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
    const post = new StoredPost(hostAt(queryable), { transports: [httpTransport] });

    const { mailbox } = await post.openInbox(await MailboxKey.generate(), transport);
    const heldMailbox = await (await queryable.store.readHead()).readObject(mailbox.link);
    expect([...(await Closure.readFrom(heldMailbox)).blobs.keys()]).toEqual(
      expect.arrayContaining([writtenTransport.link, httpTransport.schema.link, schemaRoot.link]),
    );
  });

  it("is refused by the compiler where the transport it is given is a blob, which may hold no object", () => {
    expectTypeOf<Blob>().not.toExtend<Parameters<Post["openInbox"]>[1]>();
  });

  it("is not opened at a transport object that no transport given takes, and writes nothing", async () => {
    const network = new MemoryNetwork();
    const { queryable, post } = await postAt(network);
    const placeSchema = schema("Other transport", { place: string() });
    const transport = encodeObject(placeSchema, { place: "elsewhere" });
    await expect(post.openInbox(bob, transport)).rejects.toThrow(`no transport takes ${placeSchema.link}`);
    expect(await queryable.store.get(transport.link)).toBeUndefined();
    expect(await recordedIn(queryable)).toEqual([]);
  });
});
