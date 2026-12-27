import { type Bundle, encodeBundle } from "@estoc/bundle";
import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import {
  type Blob,
  Closure,
  DataObject,
  ExtendedScope,
  emptyScope,
  encodeObject,
  type Link,
  LinkValue,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import { recordOf, statements } from "@estoc/record";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { BlobsBackend, RefusedBatch, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { inboundSchema, Tasks } from "@estoc/task";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import { publish, readClosureBlobs } from "../../identity/test/fixtures.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { httpTransport } from "../src/http.ts";
import {
  MailboxKey,
  mailboxKeySchema,
  mailboxSchema,
  outboundSchema,
  Post,
  readMailbox,
  type Transport,
  UndeliveredMessage,
} from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { recordedIn } from "./recorded.ts";
import { sealBytes } from "./sealed-bytes.ts";
import { receiveObject, tasksAt } from "./task.ts";

const { signatures } = identityKit;
const note = schema("Note", { text: string() });
const alice = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const hello = encodeObject(note, { text: "hello, Bob" });
const signature = await signatures.sign(hello, alice, await publish(alice, { at: 0 }));
const signatureBlobs = await readClosureBlobs(signature.object);
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));

async function postAt(
  network: MemoryNetwork,
  queryable = new TableQueryable(newRecordStore(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase()),
) {
  let now = 1000;
  return { queryable, post: new Post(new Tasks(queryable, () => now++), { transports: [network.transport] }) };
}

async function handOver({ queryable }: { readonly queryable: Queryable }, mailbox: DataObject<typeof mailboxSchema>) {
  await receiveObject(tasksAt(queryable), mailbox);
}

async function prepareSender(network: MemoryNetwork, backend = new BlobsBackend(nodeMemoryDatabase())) {
  const at = await postAt(network, new TableQueryable(newRecordStore(backend), nodeMemoryDatabase()));
  const queue = network.queue();
  return { ...at, queue, mailbox: queue.mailbox(bob.publicKey) };
}

const closureRootOf = (bundle: Bundle) => new Closure(bundle.root, bundle.blobs).root;

async function mailboxGivenWithout(absentLink: Link<unknown>, mailbox: DataObject<typeof mailboxSchema>) {
  const { blobs } = await Closure.readFrom(mailbox);
  const givenBlobs = Array.from(blobs.values()).filter(({ link }) => link !== absentLink);
  return new DataObject(new TaggedObject(mailbox, new ExtendedScope(emptyScope, givenBlobs)), mailboxSchema);
}

async function openReceiver(network: MemoryNetwork, backend = new BlobsBackend(nodeMemoryDatabase())) {
  const at = await postAt(network, new TableQueryable(newRecordStore(backend), nodeMemoryDatabase()));
  const queue = network.queue();
  const key = await MailboxKey.generate();
  const inbox = await at.post.openInbox(key, queue.transport);
  return { ...at, queue, key, inbox };
}

async function sendTo(network: MemoryNetwork, queryable: Queryable, mailbox: Link<DataObject<typeof mailboxSchema>>) {
  const snapshot = await queryable.store.snapshot();
  const object = new DataObject(await snapshot.readObject(mailbox), mailboxSchema);
  await (await readMailbox(object, { transports: [network.transport] })).send(await Closure.readFrom(signature.object));
}

describe("an outbox", () => {
  it("sends the closure of an object, and records that it went out once the transport takes it", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);

    const outbox = await post.outbox(mailbox);
    expect(outbox.mailbox).toBe(mailbox.link);
    const delivery = await outbox.send(signature.object);
    expect(delivery).toMatchObject({ direction: "outbound", bundle: signature.link, mailbox: mailbox.link, at: 1001 });
    expect(await recordedIn(queryable)).toEqual([delivery.link]);
    expect(
      new DataObject(await (await queryable.store.snapshot()).readObject(delivery.link), outboundSchema).data,
    ).toEqual({
      bundle: new LinkValue(signature.link),
      mailbox: new LinkValue(mailbox.link),
      at: 1001,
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
    for (const sent of [signature.object, mailbox])
      expect(
        new Set((await Closure.readFrom(await (await queryable.store.snapshot()).readObject(sent.link))).blobs.keys()),
      ).toEqual(new Set((await Closure.readFrom(sent)).blobs.keys()));
  });

  it("sends a bundle that came in at another mailbox as it came, though someone else wrote it", async () => {
    const network = new MemoryNetwork();
    const atBob = await openReceiver(network);
    await sendTo(network, atBob.queryable, atBob.inbox.mailbox);
    await atBob.inbox.receive(atBob.queue.takeOne());

    const carol = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(3));
    const queue = network.queue();
    const outbox = await atBob.post.outbox(queue.mailbox(carol.publicKey));
    const snapshot = await atBob.queryable.store.snapshot();
    await outbox.send(await snapshot.readObject(signature.link));
    const bundle = await carol.open(queue.takeOne());
    expect(bundle.root.link).toBe(signature.link);
    expect((await signatures.read(closureRootOf(bundle))).signedObject).toBe(hello.link);
  });

  it("records what it sent of an object read of another store", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    const source = new Store(new BlobsBackend(nodeMemoryDatabase()));
    await source.commit({ roots: [signature.object] });

    const root = await (await source.snapshot()).readObject(signature.link);
    const delivery = await (await post.outbox(mailbox)).send(root);
    expect((await signatures.read(closureRootOf(await bob.open(queue.takeOne())))).signedObject).toBe(hello.link);
    expect(await recordedIn(queryable)).toEqual([delivery.link]);
    const snapshot = await queryable.store.snapshot();
    expect(new Set((await Closure.readFrom(await snapshot.readObject(delivery.bundle))).blobs.keys())).toEqual(
      new Set(signatureBlobs.map(({ link }) => link)),
    );
  });

  it("records the mailbox it was made for, though the store that the mailbox was read of is closed since", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    const sourceBackend = new BlobsBackend(nodeMemoryDatabase());
    const source = new Store(sourceBackend);
    await source.commit({ roots: [mailbox] });
    const heldMailbox = new DataObject(new TaggedObject(mailbox, (await source.snapshot()).scope), mailboxSchema);

    const outbox = await post.outbox(heldMailbox);
    sourceBackend.close();
    const delivery = await outbox.send(signature.object);
    expect((await bob.open(queue.takeOne())).root.link).toBe(signature.link);
    expect(await recordedIn(queryable)).toEqual([delivery.link]);
    const snapshot = await queryable.store.snapshot();
    expect(new Set((await Closure.readFrom(await snapshot.readObject(mailbox.link))).blobs.keys())).toEqual(
      new Set((await Closure.readFrom(mailbox)).blobs.keys()),
    );
  });

  it("is not made for a mailbox whose transport reads a Record that the store lacks, and sends to it and records that once the store holds the Record", async () => {
    const network = new MemoryNetwork();
    const queue = network.queue();
    const registration = recordOf(queue.transport);
    const registeredSchema = schema("Registered queue", { registration: link() });
    const registeredTransport: Transport<typeof registeredSchema> = {
      schema: registeredSchema,
      routeTo: () => network.transport.routeTo({ name: queue.name }),
    };
    const mailbox = encodeObject(mailboxSchema, {
      key: bob.publicKey,
      transport: encodeObject(registeredSchema, { registration }),
    });
    const queryable = new TableQueryable(newRecordStore(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
    const post = new Post(new Tasks(queryable, () => 1000), { transports: [registeredTransport] });

    await expect(post.outbox(mailbox)).rejects.toThrow(RefusedBatch);
    expect(queue.take()).toEqual([]);

    await queryable.store.commit({ roots: [queue.transport] });
    const delivery = await (await post.outbox(mailbox)).send(hello);
    expect((await bob.open(queue.takeOne())).root.link).toBe(hello.link);
    expect(await recordedIn(queryable)).toEqual([queue.transport.link, delivery.link].sort());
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

  it("is not made for a mailbox given without a blob of its closure that the store does not hold, and sends nothing", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    const before = await recordedIn(queryable);

    const making = post.outbox(await mailboxGivenWithout(network.transport.schema.link, mailbox));
    await expect(making).rejects.toThrow(RefusedBatch);
    expect(queue.take()).toEqual([]);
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
    await wrappedStoreOf(queryable.store).commit({ roots: [signature.object] });
    const outbox = await post.outbox(mailbox);
    const snapshot = await queryable.store.snapshot();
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

  it("refuses an object that is a Record, and sends and records nothing", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    const outbox = await post.outbox(mailbox);
    const { object: outbound } = await outbox.send(signature.object);
    queue.take();
    const record = recordOf(outbound);
    const before = await recordedIn(queryable);

    await expect(outbox.send(record)).rejects.toThrow(`${record.link} is a Record, which is not sent`);
    expect(queue.take()).toEqual([]);
    expect(await recordedIn(queryable)).toEqual(before);
  });
});

describe("an inbox", () => {
  it("is opened at a mailbox of the key and the transport object given, which the store holds and records, with a record of its Mailbox Key and the Secret that links to", async () => {
    const network = new MemoryNetwork();
    const { queryable, queue, key, inbox } = await openReceiver(network);
    expect(await recordedIn(queryable)).toEqual([inbox.key, inbox.mailbox].sort());

    const { data } = new DataObject(await (await queryable.store.snapshot()).readObject(inbox.key), mailboxKeySchema);
    expect(data.mailbox.link).toBe(inbox.mailbox);
    const mailbox = new DataObject(await (await queryable.store.snapshot()).readObject(inbox.mailbox), mailboxSchema);
    const secret = await (await queryable.store.snapshot()).readObject(data.secret.link);
    expect(secret.bytes).toEqual(key.secret.bytes);
    expect(mailbox.data).toEqual({ key: key.publicKey, transport: new LinkValue(queue.transport.link) });
    expect(await queryable.store.get(queue.transport.link)).toMatchObject({ bytes: queue.transport.bytes });
  });

  it("records its Mailbox Key and its mailbox in one batch", async () => {
    const network = new MemoryNetwork();
    let writesLeft = 1;
    const backend = new (class extends BlobsBackend {
      override put(...given: Parameters<BlobsBackend["put"]>): Promise<number> {
        return writesLeft-- > 0 ? super.put(...given) : Promise.reject(new Error("the disk is full"));
      }
    })(nodeMemoryDatabase());
    const { queryable, post } = await postAt(
      network,
      new TableQueryable(newRecordStore(backend), nodeMemoryDatabase()),
    );

    const inbox = await post.openInbox(await MailboxKey.generate(), network.queue().transport);
    expect(await recordedIn(queryable)).toEqual([inbox.key, inbox.mailbox].sort());
  });

  it("is made again from its key, found by an index of the Mailbox Keys that are recorded", async () => {
    const network = new MemoryNetwork();
    const receiver = await openReceiver(network);
    const { queryable, queue, inbox } = receiver;
    const keyOfMailbox = schema("Key of mailbox", { mailbox: link(), key: link() });
    const keysOfMailboxes = statements
      .rowsOf(mailboxKeySchema)
      .rowsTaking(keyOfMailbox, (taking) => [taking.field("mailbox", "mailbox"), taking.link("key")]);
    const keys = [];
    for (const { data } of await readRows(
      new QueryableSnapshot(queryable, await queryable.store.snapshot()),
      keysOfMailboxes.rowsWhere("mailbox", inbox.mailbox),
    ))
      keys.push(data.key.link);
    expect(keys).toEqual([inbox.key]);

    const again = await (await postAt(network, queryable)).post.inbox(inbox.key);
    await sendTo(network, queryable, again.mailbox);
    expect(await again.receive(queue.takeOne())).toMatchObject({ bundle: signature.link, mailbox: inbox.mailbox });
  });

  it("keeps a bundle each time it arrives, with a record of each time it came in", async () => {
    const network = new MemoryNetwork({ deliversTwice: true });
    const { queryable, queue, inbox } = await openReceiver(network);
    await sendTo(network, queryable, inbox.mailbox);

    const deliveries = [];
    for (const ciphertext of queue.take()) {
      const delivery = await inbox.receive(ciphertext);
      assert.exists(delivery);
      deliveries.push(delivery);
    }
    expect(deliveries).toMatchObject([
      { direction: "inbound", bundle: signature.link, mailbox: inbox.mailbox, at: 1001 },
      { direction: "inbound", bundle: signature.link, mailbox: inbox.mailbox, at: 1002 },
    ]);
    expect(await recordedIn(queryable)).toEqual(
      [inbox.key, inbox.mailbox, ...deliveries.map(({ link }) => link)].sort(),
    );
    expect(
      (await signatures.read(await (await queryable.store.snapshot()).readObject(signature.link))).signedObject,
    ).toBe(hello.link);
  });

  it("records what it keeps with an Inbound whose via is its mailbox", async () => {
    const network = new MemoryNetwork();
    const { queryable, queue, inbox } = await openReceiver(network);
    await sendTo(network, queryable, inbox.mailbox);

    const delivery = await inbox.receive(queue.takeOne());
    assert.exists(delivery);
    expect(
      new DataObject(await (await queryable.store.snapshot()).readObject(delivery.link), inboundSchema).data,
    ).toEqual({
      bundle: new LinkValue(signature.link),
      at: 1001,
      via: new LinkValue(inbox.mailbox),
    });
  });

  it("rejects as the store does when it fails to write, and keeps what the same ciphertext holds once the store takes it", async () => {
    const network = new MemoryNetwork();
    let isDiskFull = false;
    const backend = new (class extends BlobsBackend {
      override put(...given: Parameters<BlobsBackend["put"]>): Promise<number> {
        return isDiskFull ? Promise.reject(new Error("the disk is full")) : super.put(...given);
      }
    })(nodeMemoryDatabase());
    const { queryable, queue, inbox } = await openReceiver(network, backend);
    await sendTo(network, queryable, inbox.mailbox);
    const ciphertext = queue.takeOne();

    isDiskFull = true;
    await expect(inbox.receive(ciphertext)).rejects.toThrow("the disk is full");
    isDiskFull = false;
    expect(await inbox.receive(ciphertext)).toMatchObject({ bundle: signature.link });
  });

  it("keeps nothing of a bundle that leaves out a blob in its root's closure that the store does not hold", async () => {
    const network = new MemoryNetwork();
    const { queryable, inbox } = await openReceiver(network);
    const { key } = new DataObject(await (await queryable.store.snapshot()).readObject(inbox.mailbox), mailboxSchema)
      .data;
    const sentBlobs = signatureBlobs.filter(({ link }) => link !== hello.link);

    expect(await inbox.receive(await sealBytes(key, encodeBundle(signature.link, sentBlobs)))).toBeUndefined();
    expect(await recordedIn(queryable)).toEqual([inbox.key, inbox.mailbox].sort());
    expect(await queryable.store.get(signature.link)).toBeUndefined();
  });

  it("keeps a bundle that leaves out a blob that the store holds, and gives a delivery that reads the closure of the bundle", async () => {
    const network = new MemoryNetwork();
    const { queryable, inbox } = await openReceiver(network);
    await wrappedStoreOf(queryable.store).commit({ roots: [hello] });
    const { key } = new DataObject(await (await queryable.store.snapshot()).readObject(inbox.mailbox), mailboxSchema)
      .data;
    const sentBlobs = signatureBlobs.filter(({ link }) => link !== hello.link);

    const delivery = await inbox.receive(await sealBytes(key, encodeBundle(signature.link, sentBlobs)));
    assert.exists(delivery);
    const bundle = await delivery.object.readLinkedObject(delivery.object.data.bundle.link);
    expect(new Set((await Closure.readFrom(bundle)).blobs.keys())).toEqual(
      new Set(signatureBlobs.map(({ link }) => link)),
    );
  });

  it("keeps nothing of what does not open with its key", async () => {
    const network = new MemoryNetwork();
    const { queryable, inbox } = await openReceiver(network);
    const other = await openReceiver(network);
    await sendTo(network, other.queryable, other.inbox.mailbox);

    expect(await inbox.receive(other.queue.takeOne())).toBeUndefined();
    expect(await recordedIn(queryable)).toEqual([inbox.key, inbox.mailbox].sort());
  });

  it("is opened at a transport object read of another store, in a store that holds nothing of it, and is made again from its key", async () => {
    const elsewhere = new Store(new BlobsBackend(nodeMemoryDatabase()));
    const written = encodeObject(httpTransport.schema, { url: "https://mail.example/inbox" });
    await elsewhere.commit({ roots: [written] });
    const transport = await (await elsewhere.snapshot()).readObject(written.link);
    const queryable = new TableQueryable(newRecordStore(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
    const post = new Post(tasksAt(queryable), { transports: [httpTransport] });

    const inbox = await post.openInbox(await MailboxKey.generate(), transport);
    expect((await post.inbox(inbox.key)).mailbox).toBe(inbox.mailbox);
    expect([
      ...(await Closure.readFrom(await (await queryable.store.snapshot()).readObject(inbox.mailbox))).blobs.keys(),
    ]).toEqual(expect.arrayContaining([written.link, httpTransport.schema.link, schemaRoot.link]));
  });

  it("receives once the store that its transport object was read of has closed, and keeps an Inbound whose closure its own store reads", async () => {
    const elsewhereBackend = new BlobsBackend(nodeMemoryDatabase());
    const elsewhere = new Store(elsewhereBackend);
    const written = encodeObject(httpTransport.schema, { url: "https://mail.example/inbox" });
    await elsewhere.commit({ roots: [written] });
    const transport = await (await elsewhere.snapshot()).readObject(written.link);
    const queryable = new TableQueryable(newRecordStore(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
    const key = await MailboxKey.generate();
    const inbox = await new Post(tasksAt(queryable), { transports: [httpTransport] }).openInbox(key, transport);
    elsewhereBackend.close();

    const delivery = await inbox.receive(await sealBytes(key.publicKey, encodeBundle(signature.link, signatureBlobs)));
    assert.exists(delivery);
    const inbound = await (await queryable.store.snapshot()).readObject(delivery.object.link);
    expect([...(await Closure.readFrom(inbound)).blobs.keys()]).toEqual(
      expect.arrayContaining([signature.link, hello.link, inbox.mailbox, written.link]),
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

  it("is not made from a key whose secret is not of the key its mailbox names", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, inbox } = await openReceiver(network);
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32) });
    const wrong = encodeObject(mailboxKeySchema, {
      mailbox: new DataObject(await (await queryable.store.snapshot()).readObject(inbox.mailbox), mailboxSchema),
      secret,
    });
    await queryable.store.commit({ roots: [wrong] });
    await expect(post.inbox(wrong.link)).rejects.toThrow(`${inbox.mailbox} names another key than ${wrong.link} holds`);
  });

  it("is not made from a Mailbox Key that only came to the store, with its Secret", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue } = await openReceiver(network);
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32).fill(2) });
    const mailbox = queue.mailbox(bob.publicKey);
    const sentKey = encodeObject(mailboxKeySchema, {
      mailbox,
      secret,
    });
    await handOver({ queryable }, mailbox);
    await wrappedStoreOf(queryable.store).commit({
      roots: [sentKey],
    });
    await expect(post.inbox(sentKey.link)).rejects.toThrow(
      `${sentKey.link} is not a Mailbox Key among the records of the store`,
    );
  });
});
