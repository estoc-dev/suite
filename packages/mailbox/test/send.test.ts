import { Closure, DataObject, encodeObject, LinkValue } from "@estoc/object";
import { ascending, type Queryable, QueryableSnapshot } from "@estoc/query";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import {
  deliver,
  dispatchSchema,
  MailboxKey,
  mailboxSchema,
  outboundSchema,
  pendingDispatches,
  recordedDispatches,
  send,
  undeliveredDispatchSchema,
} from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { recordedIn } from "./recorded.ts";
import { hostAt, linksOf, receiveBundle, receiveObject } from "./stored-post.ts";

const note = schema("Note", { text: string() });
const hello = encodeObject(note, { text: "hello, Bob" });
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));

async function prepareSender() {
  const network = new MemoryNetwork();
  const queryable = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
  const queue = network.queue();
  const mailbox = queue.mailbox(bob.publicKey);
  await receiveObject(hostAt(queryable), mailbox);
  await queryable.store.commit({ roots: [hello], at: 0 });
  const host = new ActionHost(queryable, () => 1000);
  const boundDeliver = deliver.boundTo({ transports: [network.transport] });
  const sendHello = async (senderHost = host) => {
    const { result } = await senderHost.perform(send, encodeObject(send.requestSchema, { root: hello, mailbox }));
    return result.readLinkedBlob(result.data.dispatch.link);
  };
  const deliverDispatch = async (dispatch: Awaited<ReturnType<typeof sendHello>>) => {
    const { result } = await host.perform(boundDeliver, encodeObject(deliver.requestSchema, { dispatch }));
    return result.readLinkedBlob(result.data.outcome.link);
  };
  return { queryable, host, queue, mailbox, boundDeliver, sendHello, deliverDispatch };
}

describe("Send", () => {
  it("gives a Dispatch of the root to the mailbox at the time that the clock gives, and sends nothing", async () => {
    const { queryable, queue, mailbox, sendHello } = await prepareSender();

    const dispatch = await sendHello();
    expect(
      new DataObject(await (await queryable.store.readHead()).readObject(dispatch.link), dispatchSchema).data,
    ).toEqual({
      bundle: new LinkValue(hello.link),
      mailbox: new LinkValue(mailbox.link),
      at: 1000,
    });
    expect(queue.take()).toEqual([]);
  });

  it("commits the Dispatch it gives, and nothing else", async () => {
    const { queryable, host, mailbox } = await prepareSender();
    const recordedBefore = await recordedIn(queryable);

    const { result, roots } = await host.perform(send, encodeObject(send.requestSchema, { root: hello, mailbox }));
    expect(linksOf(roots)).toEqual([result.data.dispatch.link]);
    expect(await recordedIn(queryable)).toEqual([...recordedBefore, ...linksOf(roots)].sort());
  });

  it("says that its mailbox takes a Mailbox, and says no schema for its root", () => {
    expect(send.targetSchemas).toEqual({ mailbox: mailboxSchema });
  });

  it("fails for a request whose mailbox is not a Mailbox, and records nothing", async () => {
    const { queryable, host } = await prepareSender();
    const recordedBefore = await recordedIn(queryable);

    const request = encodeObjectLinkingAnywhere(send.requestSchema, { root: hello, mailbox: hello });
    await expect(host.perform(send, request)).rejects.toThrow(mailboxSchema.link);
    expect(await recordedIn(queryable)).toEqual(recordedBefore);
  });

  it("fails for a root whose closure holds a Secret, and records nothing", async () => {
    const { queryable, host, mailbox } = await prepareSender();
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32) });
    const key = encodeObject(schema("Key", { secret: link() }), { secret });
    const recordedBefore = await recordedIn(queryable);

    await expect(host.perform(send, encodeObject(send.requestSchema, { root: key, mailbox }))).rejects.toThrow(
      `${secret.link} is a Secret, which is not sent`,
    );
    expect(await recordedIn(queryable)).toEqual(recordedBefore);
  });
});

describe("Deliver", () => {
  it("sends the closure of the bundle of the Dispatch to its mailbox, and gives the Outbound of the Dispatch", async () => {
    const { queryable, queue, sendHello, deliverDispatch } = await prepareSender();
    const dispatch = await sendHello();

    const outbound = await deliverDispatch(dispatch);
    expect(
      new DataObject(await (await queryable.store.readHead()).readObject(outbound.link), outboundSchema).data,
    ).toEqual({ dispatch: new LinkValue(dispatch.link) });
    const bundle = await bob.open(queue.takeOne());
    expect(bundle.root.link).toBe(hello.link);
    const { blobs } = await Closure.readFrom(await (await queryable.store.readHead()).readObject(hello.link));
    expect(new Set(bundle.blobs.map(({ link }) => link))).toEqual(new Set(blobs.keys()));
  });

  it("commits the Outbound it gives, and nothing else", async () => {
    const { queryable, host, boundDeliver, sendHello } = await prepareSender();
    const dispatch = await sendHello();
    const recordedBefore = await recordedIn(queryable);

    const { result, roots } = await host.perform(boundDeliver, encodeObject(deliver.requestSchema, { dispatch }));
    expect(linksOf(roots)).toEqual([result.data.outcome.link]);
    expect(await recordedIn(queryable)).toEqual([...recordedBefore, ...linksOf(roots)].sort());
  });

  it("gives the same Outbound each time that it delivers a Dispatch, which the mailbox takes each time", async () => {
    const { queryable, queue, sendHello, deliverDispatch } = await prepareSender();
    const dispatch = await sendHello();

    const outbound = await deliverDispatch(dispatch);
    const recordedOnce = await recordedIn(queryable);
    expect((await deliverDispatch(dispatch)).link).toBe(outbound.link);
    expect(queue.take()).toHaveLength(2);
    expect(await recordedIn(queryable)).toEqual(recordedOnce);
  });

  it.each(["later", "gone", "refused"] as const)(
    "gives an Undelivered Dispatch of the Dispatch and of the kind %s that its mailbox turns back what it sends as, and commits that alone",
    async (kind) => {
      const { queryable, queue, sendHello, deliverDispatch } = await prepareSender();
      const dispatch = await sendHello();
      queue.turnBack(kind);
      const recordedBefore = await recordedIn(queryable);

      const undelivered = await deliverDispatch(dispatch);
      expect(
        new DataObject(await (await queryable.store.readHead()).readObject(undelivered.link), undeliveredDispatchSchema)
          .data,
      ).toEqual({ dispatch: new LinkValue(dispatch.link), kind });
      expect(queue.attemptCount()).toBe(1);
      expect(await recordedIn(queryable)).toEqual([...recordedBefore, undelivered.link].sort());
    },
  );

  it("fails as its transport does where that fails with no undelivered message, and records nothing", async () => {
    const { queryable, queue, sendHello, deliverDispatch } = await prepareSender();
    const dispatch = await sendHello();
    queue.failOnce(new Error("the queue broke"));
    const recordedBefore = await recordedIn(queryable);

    await expect(deliverDispatch(dispatch)).rejects.toThrow("the queue broke");
    expect(await recordedIn(queryable)).toEqual(recordedBefore);
  });

  it("says that its dispatch takes a Dispatch", () => {
    expect(deliver.targetSchemas).toEqual({ dispatch: dispatchSchema });
  });
});

describe("the recorded Dispatches of a store", () => {
  type ListedDispatch = [bundle: unknown, mailbox: unknown, at: number, outbound: unknown, undeliveredKind: unknown];

  async function readDispatches(queryable: Queryable, rows = recordedDispatches): Promise<ListedDispatch[]> {
    const listed: ListedDispatch[] = [];
    for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
      rows.orderedBy(ascending("at")),
    ))
      listed.push([data.bundle.link, data.mailbox.link, data.at, data.outbound?.link, data.undeliveredKind]);
    return listed;
  }

  it("list the bundle, the mailbox and the time of each Dispatch that the store recorded, with its Outbound once the store records that", async () => {
    const { queryable, mailbox, sendHello, deliverDispatch } = await prepareSender();
    expect(await readDispatches(queryable)).toEqual([]);

    const dispatch = await sendHello();
    expect(await readDispatches(queryable)).toEqual([[hello.link, mailbox.link, 1000, undefined, undefined]]);

    const outbound = await deliverDispatch(dispatch);
    await sendHello(new ActionHost(queryable, () => 2000));
    expect(await readDispatches(queryable)).toEqual([
      [hello.link, mailbox.link, 1000, outbound.link, undefined],
      [hello.link, mailbox.link, 2000, undefined, undefined],
    ]);
  });

  it("list a Dispatch that its mailbox turned back with the kind that it was turned back as, and with no Outbound", async () => {
    const { queryable, queue, mailbox, sendHello, deliverDispatch } = await prepareSender();
    const dispatch = await sendHello();
    queue.turnBack("refused");
    await deliverDispatch(dispatch);
    expect(await readDispatches(queryable)).toEqual([[hello.link, mailbox.link, 1000, undefined, "refused"]]);
  });

  it("list as pending those that the store records neither an Outbound nor an Undelivered Dispatch of", async () => {
    const { queryable, queue, mailbox, sendHello, deliverDispatch } = await prepareSender();
    const delivered = await sendHello();
    const turnedBack = await sendHello(new ActionHost(queryable, () => 2000));
    await sendHello(new ActionHost(queryable, () => 3000));
    expect(await readDispatches(queryable, pendingDispatches)).toEqual([
      [hello.link, mailbox.link, 1000, undefined, undefined],
      [hello.link, mailbox.link, 2000, undefined, undefined],
      [hello.link, mailbox.link, 3000, undefined, undefined],
    ]);

    await deliverDispatch(delivered);
    queue.turnBack("later");
    await deliverDispatch(turnedBack);
    expect(await readDispatches(queryable, pendingDispatches)).toEqual([
      [hello.link, mailbox.link, 3000, undefined, undefined],
    ]);
  });

  it("list one Dispatch of a root that was sent to a mailbox twice at the same time", async () => {
    const { queryable, mailbox, sendHello } = await prepareSender();
    await sendHello();
    await sendHello();
    expect(await readDispatches(queryable)).toEqual([[hello.link, mailbox.link, 1000, undefined, undefined]]);
  });

  it("list nothing of a Dispatch and its Outbound that another store recorded and then sent", async () => {
    const { queue, mailbox, host, sendHello, deliverDispatch } = await prepareSender();
    const outbound = await deliverDispatch(await sendHello());
    queue.take();
    const { result } = await host.perform(send, encodeObject(send.requestSchema, { root: outbound, mailbox }));
    await deliverDispatch(await result.readLinkedBlob(result.data.dispatch.link));

    const receiver = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
    await receiveBundle(hostAt(receiver), await bob.open(queue.takeOne()));
    expect(await receiver.store.get(outbound.link)).toBeDefined();
    expect(await readDispatches(receiver)).toEqual([]);
  });
});
