import type { Bundle } from "@estoc/bundle";
import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { type EncodedObject, encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { link, schema, secretSchema, string } from "@estoc/schema";
import {
  BlobsBackend,
  CollectionQueryable,
  inboundSchema,
  memberObjectOf,
  OutcomesBackend,
  openOutcomesBackend,
  ReceiveBundleTask,
  recordedStatements,
  recordSchema,
  Tasks,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { assert, describe, expect, it } from "vitest";
import {
  type MailboxData,
  MailboxKey,
  mailboxAt,
  mailboxKeySchema,
  mailboxSchema,
  outboundSchema,
  Post,
  UndeliveredMessage,
} from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { recordedIn } from "./recorded.ts";
import { tasksAt } from "./task.ts";

const { signatures, publish } = identityKit;
const note = schema("Note", { text: string() });
const alice = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const hello = encodeObject(note, { text: "hello, Bob" });
const signature = await signatures.sign(hello, alice, await publish(alice, { at: 0 }));
const signatureBlobs = [...signature.blobs, hello.bytes, ...note.blobs];
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));

async function postAt(
  network: MemoryNetwork,
  queryable = new CollectionQueryable(openOutcomesBackend(nodeDatabases())),
) {
  let now = 1000;
  return { queryable, post: new Post(new Tasks(queryable, () => now++), { transports: [network.transport] }) };
}

async function handOver({ queryable }: { readonly queryable: CollectionQueryable }, mailbox: Bundle) {
  await tasksAt(queryable).run(new ReceiveBundleTask(mailbox));
}

async function prepareSender(network: MemoryNetwork, backend = new BlobsBackend(nodeDatabases())) {
  const at = await postAt(network, new CollectionQueryable(new OutcomesBackend(backend)));
  const queue = network.queue();
  const mailbox = queue.mailbox(bob.publicKey);
  await handOver(at, mailbox);
  return { ...at, queue, mailbox };
}

async function openReceiver(network: MemoryNetwork, backend = new BlobsBackend(nodeDatabases())) {
  const at = await postAt(network, new CollectionQueryable(new OutcomesBackend(backend)));
  const queue = network.queue();
  const inbox = await at.post.openInbox(() => queue.transport);
  return { ...at, queue, inbox };
}

async function sendTo(
  network: MemoryNetwork,
  queryable: CollectionQueryable,
  mailbox: Link<EncodedObject<MailboxData>>,
  blobs: Uint8Array[],
) {
  await (await mailboxAt(mailbox, queryable.store, { transports: [network.transport] })).send(signature.link, blobs);
}

describe("an outbox", () => {
  it("sends the closure of a root the store holds, and records that it went out once the transport takes it", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    await queryable.store.commit({ roots: [signature.link], blobs: signatureBlobs });

    const outbox = await post.outbox(mailbox.link);
    expect(outbox.mailbox).toBe(mailbox.link);
    const delivery = await outbox.send(signature.link);
    expect(delivery).toEqual({
      direction: "outbound",
      bundle: signature.link,
      mailbox: mailbox.link,
      at: 1002,
      link: delivery.link,
    });
    expect(await recordedIn(queryable)).toContain(delivery.link);
    expect((await readObject(queryable.store, delivery.link, outboundSchema)).data).toEqual({
      bundle: new LinkValue(signature.link),
      mailbox: new LinkValue(mailbox.link),
      at: 1002,
    });

    const bundle = await bob.open(queue.takeOne());
    expect(bundle.link).toBe(signature.link);
    expect(new Set(bundle.blobs())).toEqual(new Set((await queryable.store.closure(signature.link)).values()));
  });

  it("sends a bundle that came in at another mailbox as it came, though someone else wrote it", async () => {
    const network = new MemoryNetwork();
    const atBob = await openReceiver(network);
    await sendTo(network, atBob.queryable, atBob.inbox.mailbox, signatureBlobs);
    await atBob.inbox.receive(atBob.queue.takeOne());

    const carol = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(3));
    const queue = network.queue();
    const atCarol = queue.mailbox(carol.publicKey);
    await handOver(atBob, atCarol);
    await (await atBob.post.outbox(atCarol.link)).send(signature.link);
    const bundle = await carol.open(queue.takeOne());
    expect(bundle.link).toBe(signature.link);
    expect((await signatures.read(bundle.link, bundle)).object).toBe(hello.link);
  });

  it("records nothing when the transport cannot hand on what it sends, and rejects as the transport does", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    await queryable.store.commit({ roots: [signature.link], blobs: signatureBlobs });
    queue.turnBack("gone");
    const before = await recordedIn(queryable);

    const sending = (await post.outbox(mailbox.link)).send(signature.link);
    await expect(sending).rejects.toThrow(UndeliveredMessage);
    await expect(sending).rejects.toMatchObject({ kind: "gone" });
    expect(await recordedIn(queryable)).toEqual(before);
  });

  it("is not made for a mailbox that the transport has no route to, and rejects as the transport does", async () => {
    const network = new MemoryNetwork();
    const sender = await prepareSender(network);
    const elsewhere = new MemoryNetwork().queue().mailbox(bob.publicKey);
    await handOver(sender, elsewhere);

    const making = sender.post.outbox(elsewhere.link);
    await expect(making).rejects.toThrow(UndeliveredMessage);
    await expect(making).rejects.toMatchObject({ kind: "gone" });
  });

  it("refuses a root that the store does not hold, and sends nothing", async () => {
    const network = new MemoryNetwork();
    const { post, queue, mailbox } = await prepareSender(network);
    await expect((await post.outbox(mailbox.link)).send(signature.link)).rejects.toThrow(
      `the snapshot of the reading does not hold ${signature.link}`,
    );
    expect(queue.take()).toEqual([]);
  });

  it("refuses a root when the store no longer gives a blob of its closure, and sends and records nothing", async () => {
    let lostLink: Link<unknown> | undefined;
    const backend = new (class extends BlobsBackend {
      override get(link: Link<unknown>): Promise<Uint8Array | undefined> {
        return link === lostLink ? Promise.resolve(undefined) : super.get(link);
      }
    })(nodeDatabases());
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network, backend);
    await queryable.store.commit({ roots: [signature.link], blobs: signatureBlobs });
    const outbox = await post.outbox(mailbox.link);
    const before = await recordedIn(queryable);

    lostLink = hello.link;
    await expect(outbox.send(signature.link)).rejects.toThrow(
      `the snapshot of the reading does not hold ${hello.link}`,
    );
    expect(queue.take()).toEqual([]);
    expect(await recordedIn(queryable)).toEqual(before);
  });

  it("refuses a root whose closure holds a Secret, and sends and records nothing", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    const keySchema = schema("Key", { secret: link() });
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32) });
    const key = encodeObject(keySchema, { secret: new LinkValue(secret.link) });
    await queryable.store.commit({
      roots: [key.link],
      blobs: [key.bytes, secret.bytes, ...keySchema.blobs, ...secretSchema.blobs],
    });
    const outbox = await post.outbox(mailbox.link);
    const before = await recordedIn(queryable);

    await expect(outbox.send(key.link)).rejects.toThrow(`${secret.link} is a Secret, which is not sent`);
    expect(queue.take()).toEqual([]);
    expect(await recordedIn(queryable)).toEqual(before);
  });

  it("refuses a root that is a Record, and sends and records nothing", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue, mailbox } = await prepareSender(network);
    await queryable.store.commit({ roots: [signature.link], blobs: signatureBlobs });
    const outbox = await post.outbox(mailbox.link);
    const { link: outbound } = await outbox.send(signature.link);
    queue.take();
    const record = encodeObject(recordSchema, { object: new LinkValue(outbound) });
    const before = await recordedIn(queryable);

    await expect(outbox.send(record.link)).rejects.toThrow(`${record.link} is a Record, which is not sent`);
    expect(queue.take()).toEqual([]);
    expect(await recordedIn(queryable)).toEqual(before);
  });

  it("is not made for a mailbox that the store does not hold", async () => {
    const network = new MemoryNetwork();
    const { post } = await prepareSender(network);
    const unheldMailbox = network.queue().mailbox(bob.publicKey);
    await expect(post.outbox(unheldMailbox.link)).rejects.toThrow(`no blob is given for ${unheldMailbox.link}`);
  });
});

describe("an inbox", () => {
  it("is opened at a mailbox of its key and the transport object given, which the store holds and records, with a record of its Mailbox Key and the Secret that links to", async () => {
    const network = new MemoryNetwork();
    const { queryable, queue, inbox } = await openReceiver(network);
    expect(await recordedIn(queryable)).toEqual([inbox.key, inbox.mailbox]);

    const { data } = await readObject(queryable.store, inbox.key, mailboxKeySchema);
    expect(data.mailbox.link).toBe(inbox.mailbox);
    const mailbox = await readObject(queryable.store, inbox.mailbox, mailboxSchema);
    const key = await MailboxKey.fromSecretKey(
      (await readObject(queryable.store, data.secret.link, secretSchema)).data.bytes,
    );
    expect(mailbox.data).toEqual({ key: key.publicKey, transport: new LinkValue(queue.transport.link) });
    expect(await queryable.store.get(queue.transport.link)).toEqual(queue.transport.bytes);
  });

  it("records its Mailbox Key and its mailbox in one batch", async () => {
    const network = new MemoryNetwork();
    let writesLeft = 1;
    const backend = new (class extends BlobsBackend {
      override put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<number> {
        return writesLeft-- > 0 ? super.put(blobs) : Promise.reject(new Error("the disk is full"));
      }
    })(nodeDatabases());
    const { queryable, post } = await postAt(network, new CollectionQueryable(new OutcomesBackend(backend)));

    const inbox = await post.openInbox(() => network.queue().transport);
    expect(await recordedIn(queryable)).toEqual([inbox.key, inbox.mailbox]);
  });

  it("is made again from its key, found by an index of the Mailbox Keys that are recorded", async () => {
    const network = new MemoryNetwork();
    const receiver = await openReceiver(network);
    const { queryable, queue, inbox } = receiver;
    const keyOfMailbox = schema("Key of mailbox", { mailbox: link(), key: link() });
    const mailboxKey = memberObjectOf(mailboxKeySchema);
    const keysOfMailboxes = recordedStatements.rowsTaking(keyOfMailbox, {
      mailbox: mailboxKey.field("mailbox"),
      key: mailboxKey.link,
    });
    const keys = [];
    for await (const { data } of keysOfMailboxes
      .rowsWhere("mailbox", new LinkValue(inbox.mailbox))
      .boundTo(await queryable.snapshot()))
      keys.push(data.key.link);
    expect(keys).toEqual([inbox.key]);

    const again = await (await postAt(network, queryable)).post.inbox(inbox.key);
    await sendTo(network, queryable, again.mailbox, signatureBlobs);
    expect(await again.receive(queue.takeOne())).toMatchObject({ bundle: signature.link, mailbox: inbox.mailbox });
  });

  it("keeps a bundle each time it arrives, with a record of each time it came in", async () => {
    const network = new MemoryNetwork({ twice: true });
    const { queryable, queue, inbox } = await openReceiver(network);
    await sendTo(network, queryable, inbox.mailbox, signatureBlobs);

    const deliveries = [];
    for (const ciphertext of queue.take()) {
      const delivery = await inbox.receive(ciphertext);
      assert.exists(delivery);
      deliveries.push(delivery);
    }
    expect(deliveries.map(({ link, ...delivery }) => delivery)).toEqual([
      { direction: "inbound", bundle: signature.link, mailbox: inbox.mailbox, at: 1001 },
      { direction: "inbound", bundle: signature.link, mailbox: inbox.mailbox, at: 1002 },
    ]);
    expect(await recordedIn(queryable)).toEqual([inbox.key, inbox.mailbox, ...deliveries.map(({ link }) => link)]);
    expect((await signatures.read(signature.link, queryable.store)).object).toBe(hello.link);
  });

  it("records what it keeps with an Inbound whose via is its mailbox", async () => {
    const network = new MemoryNetwork();
    const { queryable, queue, inbox } = await openReceiver(network);
    await sendTo(network, queryable, inbox.mailbox, signatureBlobs);

    const delivery = await inbox.receive(queue.takeOne());
    assert.exists(delivery);
    expect((await readObject(queryable.store, delivery.link, inboundSchema)).data).toEqual({
      bundle: new LinkValue(signature.link),
      at: 1001,
      via: new LinkValue(inbox.mailbox),
    });
  });

  it("rejects as the store does when it fails to write, and keeps what the same ciphertext holds once the store takes it", async () => {
    const network = new MemoryNetwork();
    let isDiskFull = false;
    const backend = new (class extends BlobsBackend {
      override put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<number> {
        return isDiskFull ? Promise.reject(new Error("the disk is full")) : super.put(blobs);
      }
    })(nodeDatabases());
    const { queryable, queue, inbox } = await openReceiver(network, backend);
    await sendTo(network, queryable, inbox.mailbox, signatureBlobs);
    const ciphertext = queue.takeOne();

    isDiskFull = true;
    await expect(inbox.receive(ciphertext)).rejects.toThrow("the disk is full");
    isDiskFull = false;
    expect(await inbox.receive(ciphertext)).toMatchObject({ bundle: signature.link });
  });

  it("keeps nothing of a bundle that leaves out a blob in its root's closure that the store does not hold", async () => {
    const network = new MemoryNetwork();
    const { queryable, queue, inbox } = await openReceiver(network);
    await sendTo(network, queryable, inbox.mailbox, [...signature.blobs, ...note.blobs]);

    expect(await inbox.receive(queue.takeOne())).toBeUndefined();
    expect(await recordedIn(queryable)).toEqual([inbox.key, inbox.mailbox]);
    expect(await queryable.store.get(signature.link)).toBeUndefined();
  });

  it("keeps nothing of what does not open with its key", async () => {
    const network = new MemoryNetwork();
    const { queryable, inbox } = await openReceiver(network);
    const other = await openReceiver(network);
    await sendTo(network, other.queryable, other.inbox.mailbox, signatureBlobs);

    expect(await inbox.receive(other.queue.takeOne())).toBeUndefined();
    expect(await recordedIn(queryable)).toEqual([inbox.key, inbox.mailbox]);
  });

  it("is not opened at a transport object that no transport given takes, and writes nothing", async () => {
    const network = new MemoryNetwork();
    const { queryable, post } = await postAt(network);
    const placeSchema = schema("Other transport", { place: string() });
    const transport = encodeObject(placeSchema, { place: "elsewhere" });
    await expect(post.openInbox(() => transport)).rejects.toThrow(`no transport takes ${placeSchema.link}`);
    expect(await queryable.store.get(transport.link)).toBeUndefined();
    expect(await recordedIn(queryable)).toEqual([]);
  });

  it("is not made from a key whose secret is not of the key its mailbox names", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, inbox } = await openReceiver(network);
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32) });
    const wrong = encodeObject(mailboxKeySchema, {
      mailbox: new LinkValue(inbox.mailbox),
      secret: new LinkValue(secret.link),
    });
    await queryable.store.commit({ statements: [wrong.link], blobs: [wrong.bytes, secret.bytes] });
    await expect(post.inbox(wrong.link)).rejects.toThrow(`${inbox.mailbox} names another key than ${wrong.link} holds`);
  });

  it("is not made from a Mailbox Key that only came to the store, with its Secret", async () => {
    const network = new MemoryNetwork();
    const { queryable, post, queue } = await openReceiver(network);
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32).fill(2) });
    const mailbox = queue.mailbox(bob.publicKey);
    const sentKey = encodeObject(mailboxKeySchema, {
      mailbox: new LinkValue(mailbox.link),
      secret: new LinkValue(secret.link),
    });
    await handOver({ queryable }, mailbox);
    await queryable.store.commit({
      roots: [sentKey.link],
      blobs: [sentKey.bytes, secret.bytes, ...mailboxKeySchema.blobs],
    });
    await expect(post.inbox(sentKey.link)).rejects.toThrow(
      `${sentKey.link} is not a Mailbox Key among the records of the store`,
    );
  });
});
