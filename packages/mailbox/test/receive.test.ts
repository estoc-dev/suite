import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { type Blob, encodeObject, LinkValue, readObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { inboundSchema, perform, Tasks } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { readClosureBlobs } from "../../identity/test/fixtures.ts";
import { mailboxAt, mailboxKeySchema, Post, receive } from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { recordedIn } from "./recorded.ts";

const { signatures, publish } = identityKit;
const note = schema("Note", { text: string() });
const alice = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const hello = encodeObject(note, { text: "hello, Bob" });
const signature = await signatures.sign(hello, alice, await publish(alice, { at: 0 }));
const signatureBlobs = await readClosureBlobs(signature.object);

async function openReceiver(network = new MemoryNetwork()) {
  const queryable = new TableQueryable(new Store(new BlobsBackend(nodeDatabase())));
  let latestTime = 1000;
  const tasks = new Tasks(queryable, () => ++latestTime);
  const queue = network.queue();
  const inbox = await new Post(tasks, { transports: [network.transport] }).openInbox(() => queue.transport);
  const sendToIt = async (blobs: Blob[]) => {
    await (await mailboxAt(inbox.mailbox, queryable.store, { transports: [network.transport] })).send(
      signature.link,
      blobs,
    );
    return queue.takeOne();
  };
  return {
    network,
    queryable,
    tasks,
    inbox,
    mailboxKey: new LinkValue(inbox.key),
    sendToIt,
    latestTime: () => latestTime,
  };
}

describe("Receive", () => {
  it("keeps the bundle that the ciphertext opens to with the Mailbox Key, and gives the Inbound of it at the time of its task", async () => {
    const { queryable, tasks, inbox, mailboxKey, sendToIt, latestTime } = await openReceiver();
    const ciphertext = await sendToIt(signatureBlobs);

    const { result } = await perform(tasks, receive, { mailboxKey, ciphertext });
    assert.exists(result.data.inbound);
    expect((await readObject(queryable.store, result.data.inbound.link, inboundSchema)).data).toEqual({
      bundle: new LinkValue(signature.link),
      at: latestTime(),
      via: new LinkValue(inbox.mailbox),
    });
    expect(await queryable.store.get(hello.link)).toMatchObject({ bytes: hello.bytes });
  });

  it("commits the bundle it took and the Inbound of it, and nothing else", async () => {
    const { queryable, tasks, mailboxKey, sendToIt } = await openReceiver();
    const ciphertext = await sendToIt(signatureBlobs);
    const recordedBefore = await recordedIn(queryable);

    const { result, commits } = await perform(tasks, receive, { mailboxKey, ciphertext });
    expect(commits).toEqual([signature.link, result.data.inbound?.link]);
    expect(await recordedIn(queryable)).toEqual([...recordedBefore, commits[1]].sort());
  });

  it("gives no Inbound of what does not open with the Mailbox Key, and commits nothing", async () => {
    const { network, tasks, mailboxKey } = await openReceiver();
    const other = await openReceiver(network);
    const ciphertext = await other.sendToIt(signatureBlobs);

    const { result, commits } = await perform(tasks, receive, { mailboxKey, ciphertext });
    expect(result.data).toEqual({});
    expect(commits).toEqual([]);
  });

  it("gives no Inbound of a bundle that leaves out a blob that its root links to and the store does not hold, and commits nothing", async () => {
    const { queryable, tasks, mailboxKey, sendToIt } = await openReceiver();
    const ciphertext = await sendToIt(signatureBlobs.filter(({ link }) => link !== hello.link));

    const { result, commits } = await perform(tasks, receive, { mailboxKey, ciphertext });
    expect(result.data).toEqual({});
    expect(commits).toEqual([]);
    expect(await queryable.store.get(signature.link)).toBeUndefined();
  });

  it("says that its mailbox key takes a Mailbox Key", () => {
    expect(receive.targetSchemas).toEqual({ mailboxKey: mailboxKeySchema });
  });

  it("fails for a request whose mailbox key is not a Mailbox Key, and records nothing", async () => {
    const { queryable, tasks, inbox, sendToIt } = await openReceiver();
    const ciphertext = await sendToIt(signatureBlobs);
    const recordedBefore = await recordedIn(queryable);

    const request = receive.requestSchema.validate({ mailboxKey: new LinkValue(inbox.mailbox), ciphertext });
    await expect(perform(tasks, receive, request)).rejects.toThrow(mailboxKeySchema.link);
    expect(await recordedIn(queryable)).toEqual(recordedBefore);
  });
});
