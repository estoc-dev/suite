import { type BlobAt, Closure, DataObject, encodeObject, LinkValue } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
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
  type Dispatch = BlobAt<DataObject<typeof dispatchSchema>>;
  const sendHello = async (after?: Dispatch): Promise<Dispatch> => {
    const request = { root: hello, mailbox, ...(after === undefined ? {} : { after }) };
    const { result } = await host.perform(send, encodeObject(send.requestSchema, request));
    return result.readLinkedBlob(result.data.dispatch.link);
  };
  const requestToDeliver = (dispatch: Dispatch) => encodeObject(deliver.requestSchema, { dispatch });
  const deliverDispatch = async (dispatch: Dispatch) => {
    const { result } = await host.perform(boundDeliver, requestToDeliver(dispatch));
    return result.readLinkedBlob(result.data.outcome.link);
  };
  return { queryable, host, queue, mailbox, boundDeliver, sendHello, requestToDeliver, deliverDispatch };
}

describe("Send", () => {
  const readDispatch = async (
    queryable: Queryable,
    { link }: { readonly link: Parameters<Queryable["store"]["get"]>[0] },
  ) => new DataObject(await (await queryable.store.readHead()).readObject(link), dispatchSchema).data;

  it("gives a Dispatch of the root to the mailbox that follows none, and sends nothing", async () => {
    const { queryable, queue, mailbox, sendHello } = await prepareSender();

    const dispatch = await sendHello();
    expect(await readDispatch(queryable, dispatch)).toEqual({
      bundle: new LinkValue(hello.link),
      mailbox: new LinkValue(mailbox.link),
    });
    expect(queue.take()).toEqual([]);
  });

  it("gives a Dispatch that follows the one that its request names, and the same one each time it is asked that", async () => {
    const { queryable, mailbox, sendHello } = await prepareSender();
    const first = await sendHello();

    const next = await sendHello(first);
    expect(await readDispatch(queryable, next)).toEqual({
      bundle: new LinkValue(hello.link),
      mailbox: new LinkValue(mailbox.link),
      after: new LinkValue(first.link),
    });
    expect((await sendHello(first)).link).toBe(next.link);
    expect((await sendHello(next)).link).not.toBe(next.link);
  });

  it("commits the Dispatch it gives, and nothing else", async () => {
    const { queryable, host, mailbox } = await prepareSender();
    const recordedBefore = await recordedIn(queryable);

    const { result, roots } = await host.perform(send, encodeObject(send.requestSchema, { root: hello, mailbox }));
    expect(linksOf(roots)).toEqual([result.data.dispatch.link]);
    expect(await recordedIn(queryable)).toEqual([...recordedBefore, ...linksOf(roots)].sort());
  });

  it("says that its mailbox takes a Mailbox and its after a Dispatch, and says no schema for its root", () => {
    expect(send.targetSchemas).toEqual({ mailbox: mailboxSchema, after: dispatchSchema });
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

  it("has its request and the Outbound it gives committed, and nothing else", async () => {
    const { queryable, host, boundDeliver, sendHello, requestToDeliver } = await prepareSender();
    const dispatch = await sendHello();
    const recordedBefore = await recordedIn(queryable);

    const { result, roots } = await host.perform(boundDeliver, requestToDeliver(dispatch));
    expect(linksOf(roots)).toEqual([result.data.outcome.link]);
    expect(await recordedIn(queryable)).toEqual(
      [...recordedBefore, requestToDeliver(dispatch).link, ...linksOf(roots)].sort(),
    );
  });

  it("is refused a second time for a Dispatch, which its mailbox is so handed once", async () => {
    const { queryable, queue, sendHello, deliverDispatch } = await prepareSender();
    const dispatch = await sendHello();
    await deliverDispatch(dispatch);
    const recordedOnce = await recordedIn(queryable);

    await expect(deliverDispatch(dispatch)).rejects.toThrow("was performed already");
    expect(queue.take()).toHaveLength(1);
    expect(await recordedIn(queryable)).toEqual(recordedOnce);
  });

  it.each(["later", "gone", "refused"] as const)(
    "gives an Undelivered Dispatch of the Dispatch and of the kind %s that its mailbox turns back what it sends as, and has that committed with its request",
    async (kind) => {
      const { queryable, queue, sendHello, requestToDeliver, deliverDispatch } = await prepareSender();
      const dispatch = await sendHello();
      queue.turnBack(kind);
      const recordedBefore = await recordedIn(queryable);

      const undelivered = await deliverDispatch(dispatch);
      expect(
        new DataObject(await (await queryable.store.readHead()).readObject(undelivered.link), undeliveredDispatchSchema)
          .data,
      ).toEqual({ dispatch: new LinkValue(dispatch.link), kind });
      expect(queue.attemptCount()).toBe(1);
      expect(await recordedIn(queryable)).toEqual(
        [...recordedBefore, requestToDeliver(dispatch).link, undelivered.link].sort(),
      );
    },
  );

  it("fails as its transport does where that fails with no undelivered message, which leaves its request alone recorded, and is refused for that Dispatch after", async () => {
    const { queryable, queue, sendHello, requestToDeliver, deliverDispatch } = await prepareSender();
    const dispatch = await sendHello();
    queue.failOnce(new Error("the queue broke"));
    const recordedBefore = await recordedIn(queryable);

    await expect(deliverDispatch(dispatch)).rejects.toThrow("the queue broke");
    expect(await recordedIn(queryable)).toEqual([...recordedBefore, requestToDeliver(dispatch).link].sort());
    await expect(deliverDispatch(dispatch)).rejects.toThrow("was performed already");
    expect(queue.attemptCount()).toBe(1);
  });

  it("says that its dispatch takes a Dispatch", () => {
    expect(deliver.targetSchemas).toEqual({ dispatch: dispatchSchema });
  });
});

describe("the recorded Dispatches of a store", () => {
  type ListedDispatch = [dispatch: unknown, after: unknown, isRequested: boolean, outbound: unknown, kind: unknown];

  async function readDispatches(queryable: Queryable, rows = recordedDispatches): Promise<ListedDispatch[]> {
    const listed = await new QueryableSnapshot(queryable, await queryable.store.readHead()).bind(rows).readRoots();
    return Array.from(
      listed,
      ({ data }): ListedDispatch => [
        data.dispatch.link,
        data.after?.link,
        data.request !== undefined,
        data.outbound?.link,
        data.undeliveredKind,
      ],
    ).sort();
  }

  it("list the bundle and the mailbox of each Dispatch that the store recorded", async () => {
    const { queryable, mailbox, sendHello } = await prepareSender();
    await sendHello();
    const rows = await new QueryableSnapshot(queryable, await queryable.store.readHead())
      .bind(recordedDispatches)
      .readRoots();
    expect(Array.from(rows, ({ data }) => [data.bundle.link, data.mailbox.link])).toEqual([[hello.link, mailbox.link]]);
  });

  it("list each Dispatch with the one it follows, with its request once it is given to Deliver, and with its Outbound once the store records that", async () => {
    const { queryable, sendHello, deliverDispatch } = await prepareSender();
    expect(await readDispatches(queryable)).toEqual([]);

    const dispatch = await sendHello();
    expect(await readDispatches(queryable)).toEqual([[dispatch.link, undefined, false, undefined, undefined]]);

    const outbound = await deliverDispatch(dispatch);
    const next = await sendHello(dispatch);
    expect(await readDispatches(queryable)).toEqual(
      [
        [dispatch.link, undefined, true, outbound.link, undefined],
        [next.link, dispatch.link, false, undefined, undefined],
      ].sort(),
    );
  });

  it("list a Dispatch that its mailbox turned back with the kind that it was turned back as, and with no Outbound", async () => {
    const { queryable, queue, sendHello, deliverDispatch } = await prepareSender();
    const dispatch = await sendHello();
    queue.turnBack("refused");
    await deliverDispatch(dispatch);
    expect(await readDispatches(queryable)).toEqual([[dispatch.link, undefined, true, undefined, "refused"]]);
  });

  it("list as pending those that were not given to Deliver, whatever became of the ones that were", async () => {
    const { queryable, queue, sendHello, deliverDispatch } = await prepareSender();
    const delivered = await sendHello();
    const turnedBack = await sendHello(delivered);
    const failed = await sendHello(turnedBack);
    const pending = await sendHello(failed);
    expect(await readDispatches(queryable, pendingDispatches)).toHaveLength(4);

    await deliverDispatch(delivered);
    queue.turnBack("later");
    await deliverDispatch(turnedBack);
    queue.takeAgain();
    queue.failOnce(new Error("the queue broke"));
    await expect(deliverDispatch(failed)).rejects.toThrow("the queue broke");
    expect(await readDispatches(queryable, pendingDispatches)).toEqual([
      [pending.link, failed.link, false, undefined, undefined],
    ]);
    expect(await readDispatches(queryable)).toContainEqual([failed.link, turnedBack.link, true, undefined, undefined]);
  });

  it("list one Dispatch of a root that was sent to a mailbox twice", async () => {
    const { queryable, sendHello } = await prepareSender();
    const dispatch = await sendHello();
    await sendHello();
    expect(await readDispatches(queryable)).toEqual([[dispatch.link, undefined, false, undefined, undefined]]);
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
