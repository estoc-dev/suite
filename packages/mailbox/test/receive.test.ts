import { encodeBundle } from "@estoc/bundle";
import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { Closure, DataObject, encodeObject, LinkValue } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost, inboundSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { publish, readClosureBlobs } from "../../identity/test/fixtures.ts";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { MailboxKey, mailboxKeySchema, mailboxSchema, readMailbox, receive } from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { recordedIn } from "./recorded.ts";
import { sealBytes } from "./sealed-bytes.ts";
import { linksOf, StoredPost } from "./stored-post.ts";

const { signatures } = identityKit;
const note = schema("Note", { text: string() });
const alice = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const hello = encodeObject(note, { text: "hello, Bob" });
const signature = await signatures.sign(hello, alice, await publish(alice, { at: 0 }));
const signatureBlobs = await readClosureBlobs(signature.object);

async function openReceiver(network = new MemoryNetwork()) {
  const queryable = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
  let latestTime = 1000;
  const host = new ActionHost(queryable, () => ++latestTime);
  const queue = network.queue();
  const post = new StoredPost(host, { transports: [network.transport] });
  const inbox = await post.openInbox(await MailboxKey.generate(), queue.transport);
  const snapshot = await queryable.store.readHead();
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
    host,
    inbox,
    mailboxKey: new DataObject(await (await queryable.store.readHead()).readObject(inbox.key), mailboxKeySchema),
    sendToIt,
    sealToIt: (bundle: Uint8Array) => sealBytes(mailbox.data.key, bundle),
    latestTime: () => latestTime,
  };
}

describe("Receive", () => {
  it("keeps the bundle that the ciphertext opens to with the Mailbox Key, and gives the Inbound of it at the time that the clock gives", async () => {
    const { queryable, host, inbox, mailboxKey, sendToIt, latestTime } = await openReceiver();
    const ciphertext = await sendToIt();

    const { result } = await host.perform(receive, encodeObject(receive.requestSchema, { mailboxKey, ciphertext }));
    assert.exists(result.data.inbound);
    expect(
      new DataObject(await (await queryable.store.readHead()).readObject(result.data.inbound.link), inboundSchema).data,
    ).toEqual({
      bundle: new LinkValue(signature.link),
      at: latestTime(),
      via: new LinkValue(inbox.mailbox),
    });
    expect(await queryable.store.get(hello.link)).toMatchObject({ bytes: hello.bytes });
  });

  it("commits the Inbound of the bundle it took, which holds the bundle, and nothing else", async () => {
    const { queryable, host, mailboxKey, sendToIt } = await openReceiver();
    const ciphertext = await sendToIt();
    const recordedBefore = await recordedIn(queryable);

    const { result, roots } = await host.perform(
      receive,
      encodeObject(receive.requestSchema, { mailboxKey, ciphertext }),
    );
    expect(linksOf(roots)).toEqual([result.data.inbound?.link]);
    expect(await queryable.store.get(signature.link)).toBeDefined();
    expect(await recordedIn(queryable)).toEqual([...recordedBefore, ...linksOf(roots)].sort());
  });

  it("gives no Inbound of what does not open with the Mailbox Key, and commits nothing", async () => {
    const { network, host, mailboxKey } = await openReceiver();
    const other = await openReceiver(network);
    const ciphertext = await other.sendToIt();

    const { result, roots } = await host.perform(
      receive,
      encodeObject(receive.requestSchema, { mailboxKey, ciphertext }),
    );
    expect(result.data).toEqual({});
    expect(linksOf(roots)).toEqual([]);
  });

  it("gives no Inbound of a bundle that leaves out a blob that its root links to and the store does not hold, and commits nothing", async () => {
    const { queryable, host, mailboxKey, sealToIt } = await openReceiver();
    const sentBlobs = signatureBlobs.filter(({ link }) => link !== hello.link);
    const ciphertext = await sealToIt(encodeBundle(signature.link, sentBlobs));

    const { result, roots } = await host.perform(
      receive,
      encodeObject(receive.requestSchema, { mailboxKey, ciphertext }),
    );
    expect(result.data).toEqual({});
    expect(linksOf(roots)).toEqual([]);
    expect(await queryable.store.get(signature.link)).toBeUndefined();
  });

  it("says that its mailbox key takes a Mailbox Key", () => {
    expect(receive.targetSchemas).toEqual({ mailboxKey: mailboxKeySchema });
  });

  it("fails for a request whose mailbox key is not a Mailbox Key, and records nothing", async () => {
    const { queryable, host, inbox, sendToIt } = await openReceiver();
    const ciphertext = await sendToIt();
    const recordedBefore = await recordedIn(queryable);

    const mailbox = await (await queryable.store.readHead()).readObject(inbox.mailbox);
    const request = encodeObjectLinkingAnywhere(receive.requestSchema, { mailboxKey: mailbox, ciphertext });
    await expect(host.perform(receive, request)).rejects.toThrow(mailboxKeySchema.link);
    expect(await recordedIn(queryable)).toEqual(recordedBefore);
  });
});
