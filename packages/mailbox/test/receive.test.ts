import { encodeBundle } from "@estoc/bundle";
import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { Closure, DataObject, encodeObject, LinkValue, type SchemaObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { inboundSchema, Tasks } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { publish, readClosureBlobs } from "../../identity/test/fixtures.ts";
import { newRecordStore } from "../../record/test/stores.ts";
import { MailboxKey, mailboxKeySchema, mailboxSchema, Post, readMailbox, receive } from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { recordedIn } from "./recorded.ts";
import { sealBytes } from "./sealed-bytes.ts";

const { signatures } = identityKit;
const note = schema("Note", { text: string() });
const alice = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const hello = encodeObject(note, { text: "hello, Bob" });
const signature = await signatures.sign(hello, alice, await publish(alice, { at: 0 }));
const signatureBlobs = await readClosureBlobs(signature.object);

async function openReceiver(network = new MemoryNetwork()) {
  const queryable = new TableQueryable(newRecordStore(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
  let latestTime = 1000;
  const tasks = new Tasks(queryable, () => ++latestTime);
  const queue = network.queue();
  const post = new Post(tasks, { transports: [network.transport] });
  const inbox = await post.openInbox(await MailboxKey.generate(), queue.transport);
  const snapshot = await queryable.store.snapshot();
  const mailbox = new DataObject(await snapshot.readObject(inbox.mailbox), mailboxSchema);
  const sendToIt = async () => {
    await (await readMailbox(mailbox, { transports: [network.transport] })).send(
      await Closure.readFrom(signature.object),
    );
    return queue.takeOne();
  };
  return {
    network,
    queryable,
    tasks,
    inbox,
    mailboxKey: new DataObject(await (await queryable.store.snapshot()).readObject(inbox.key), mailboxKeySchema),
    sendToIt,
    sealToIt: (bundle: Uint8Array) => sealBytes(mailbox.data.key, bundle),
    latestTime: () => latestTime,
  };
}

describe("Receive", () => {
  it("keeps the bundle that the ciphertext opens to with the Mailbox Key, and gives the Inbound of it at the time of its task", async () => {
    const { queryable, tasks, inbox, mailboxKey, sendToIt, latestTime } = await openReceiver();
    const ciphertext = await sendToIt();

    const { result } = await receive.perform(tasks, encodeObject(receive.requestSchema, { mailboxKey, ciphertext }));
    assert.exists(result.data.inbound);
    expect(
      new DataObject(await (await queryable.store.snapshot()).readObject(result.data.inbound.link), inboundSchema).data,
    ).toEqual({
      bundle: new LinkValue(signature.link),
      at: latestTime(),
      via: new LinkValue(inbox.mailbox),
    });
    expect(await queryable.store.get(hello.link)).toMatchObject({ bytes: hello.bytes });
  });

  it("commits the Inbound of the bundle it took, which holds the bundle, and nothing else", async () => {
    const { queryable, tasks, mailboxKey, sendToIt } = await openReceiver();
    const ciphertext = await sendToIt();
    const recordedBefore = await recordedIn(queryable);

    const { result, commits } = await receive.perform(
      tasks,
      encodeObject(receive.requestSchema, { mailboxKey, ciphertext }),
    );
    expect(commits).toEqual([result.data.inbound?.link]);
    expect(await queryable.store.get(signature.link)).toBeDefined();
    expect(await recordedIn(queryable)).toEqual([...recordedBefore, ...commits].sort());
  });

  it("gives no Inbound of what does not open with the Mailbox Key, and commits nothing", async () => {
    const { network, tasks, mailboxKey } = await openReceiver();
    const other = await openReceiver(network);
    const ciphertext = await other.sendToIt();

    const { result, commits } = await receive.perform(
      tasks,
      encodeObject(receive.requestSchema, { mailboxKey, ciphertext }),
    );
    expect(result.data).toEqual({});
    expect(commits).toEqual([]);
  });

  it("gives no Inbound of a bundle that leaves out a blob that its root links to and the store does not hold, and commits nothing", async () => {
    const { queryable, tasks, mailboxKey, sealToIt } = await openReceiver();
    const sentBlobs = signatureBlobs.filter(({ link }) => link !== hello.link);
    const ciphertext = await sealToIt(encodeBundle(signature.link, sentBlobs));

    const { result, commits } = await receive.perform(
      tasks,
      encodeObject(receive.requestSchema, { mailboxKey, ciphertext }),
    );
    expect(result.data).toEqual({});
    expect(commits).toEqual([]);
    expect(await queryable.store.get(signature.link)).toBeUndefined();
  });

  it("says that its mailbox key takes a Mailbox Key", () => {
    expect(receive.targetSchemas).toEqual({ mailboxKey: mailboxKeySchema });
  });

  it("fails for a request whose mailbox key is not a Mailbox Key, and records nothing", async () => {
    const { queryable, tasks, inbox, sendToIt } = await openReceiver();
    const ciphertext = await sendToIt();
    const recordedBefore = await recordedIn(queryable);

    const mailbox = await (await queryable.store.snapshot()).readObject(inbox.mailbox);
    const { requestSchema } = receive;
    // why: written as an object of any fields, as the compiler refuses a request whose mailbox key is no Mailbox Key.
    const request = new DataObject(
      encodeObject<SchemaObject>(requestSchema, { mailboxKey: mailbox, ciphertext }),
      requestSchema,
    );
    await expect(receive.perform(tasks, request)).rejects.toThrow(mailboxKeySchema.link);
    expect(await recordedIn(queryable)).toEqual(recordedBefore);
  });
});
