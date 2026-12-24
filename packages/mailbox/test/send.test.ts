import { Closure, DataObject, encodeObject, Reference } from "@estoc/object";
import { ascending, type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { perform, ReceiveBundleTask, Tasks } from "@estoc/task";
import { describe, expect, it } from "vitest";
import {
  MailboxKey,
  mailboxSchema,
  outboundSchema,
  recordedOutbounds,
  send,
  UndeliveredMessage,
} from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { recordedIn } from "./recorded.ts";
import { tasksAt } from "./task.ts";

const note = schema("Note", { text: string() });
const hello = encodeObject(note, { text: "hello, Bob" });
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));

async function prepareSender() {
  const network = new MemoryNetwork();
  const queryable = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
  const queue = network.queue();
  const mailbox = queue.mailbox(bob.publicKey);
  await tasksAt(queryable).run(new ReceiveBundleTask(mailbox));
  await queryable.store.commit({ roots: [hello] });
  const environment = { transports: [network.transport] };
  return { queryable, tasks: new Tasks(queryable, () => 1000), queue, mailbox, environment };
}

describe("Send", () => {
  it("sends the closure of the root to the mailbox, and gives the Outbound of it at the time of its task", async () => {
    const { queryable, tasks, queue, mailbox, environment } = await prepareSender();
    const request = encodeObject(send.requestSchema, {
      root: Reference.fromBlob(hello),
      mailbox: Reference.fromBlob(mailbox),
    });

    const { result } = await perform(tasks, send.boundTo(environment), request);
    expect(
      new DataObject(await (await queryable.store.snapshot()).readObject(result.data.outbound.link), outboundSchema)
        .data,
    ).toEqual({
      bundle: Reference.fromBlob(hello),
      mailbox: Reference.fromBlob(mailbox),
      at: 1000,
    });
    const bundle = await bob.open(queue.takeOne());
    expect(bundle.root.link).toBe(hello.link);
    const { blobs } = await Closure.readFrom(await (await queryable.store.snapshot()).readObject(hello.link));
    expect(new Set(bundle.blobs.map(({ link }) => link))).toEqual(new Set(blobs.keys()));
  });

  it("commits the Outbound it gives, and nothing else", async () => {
    const { queryable, tasks, mailbox, environment } = await prepareSender();
    const recordedBefore = await recordedIn(queryable);

    const { result, commits } = await perform(
      tasks,
      send.boundTo(environment),
      encodeObject(send.requestSchema, {
        root: Reference.fromBlob(hello),
        mailbox: Reference.fromBlob(mailbox),
      }),
    );
    expect(commits).toEqual([result.data.outbound.link]);
    expect(await recordedIn(queryable)).toEqual([...recordedBefore, ...commits].sort());
  });

  it("fails as the transport does when the mailbox turns back what it sends, and records nothing", async () => {
    const { queryable, tasks, queue, mailbox, environment } = await prepareSender();
    queue.turnBack("gone");
    const recordedBefore = await recordedIn(queryable);

    const sending = perform(
      tasks,
      send.boundTo(environment),
      encodeObject(send.requestSchema, {
        root: Reference.fromBlob(hello),
        mailbox: Reference.fromBlob(mailbox),
      }),
    );
    await expect(sending).rejects.toThrow(UndeliveredMessage);
    await expect(sending).rejects.toMatchObject({ kind: "gone" });
    expect(await recordedIn(queryable)).toEqual(recordedBefore);
  });

  it("says that its mailbox takes a Mailbox, and says no schema for its root", () => {
    expect(send.targetSchemas).toEqual({ mailbox: mailboxSchema });
  });

  it("fails for a request whose mailbox is not a Mailbox, and sends and records nothing", async () => {
    const { queryable, tasks, queue, environment } = await prepareSender();
    const recordedBefore = await recordedIn(queryable);

    const { requestSchema } = send;
    const request = encodeObject(
      requestSchema,
      requestSchema.validate({ root: Reference.fromBlob(hello), mailbox: Reference.fromBlob(hello) }),
    );
    await expect(perform(tasks, send.boundTo(environment), request)).rejects.toThrow(mailboxSchema.link);
    expect(queue.take()).toEqual([]);
    expect(await recordedIn(queryable)).toEqual(recordedBefore);
  });
});

describe("the recorded Outbounds of a store", () => {
  async function outboundsIn(queryable: Queryable) {
    const listed: [bundle: unknown, mailbox: unknown, at: number][] = [];
    for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
      recordedOutbounds.orderedBy(ascending("at")),
    ))
      listed.push([data.bundle.link, data.mailbox.link, data.at]);
    return listed;
  }

  it("list the root, the mailbox and the time of each Outbound that the store recorded", async () => {
    const { queryable, tasks, mailbox, environment } = await prepareSender();
    const request = encodeObject(send.requestSchema, {
      root: Reference.fromBlob(hello),
      mailbox: Reference.fromBlob(mailbox),
    });
    expect(await outboundsIn(queryable)).toEqual([]);

    await perform(tasks, send.boundTo(environment), request);
    expect(await outboundsIn(queryable)).toEqual([[hello.link, mailbox.link, 1000]]);

    await perform(new Tasks(queryable, () => 2000), send.boundTo(environment), request);
    expect(await outboundsIn(queryable)).toEqual([
      [hello.link, mailbox.link, 1000],
      [hello.link, mailbox.link, 2000],
    ]);
  });

  it("list one Outbound of two sends of a root to a mailbox at the same time", async () => {
    const { queryable, tasks, queue, mailbox, environment } = await prepareSender();
    const request = encodeObject(send.requestSchema, {
      root: Reference.fromBlob(hello),
      mailbox: Reference.fromBlob(mailbox),
    });
    await perform(tasks, send.boundTo(environment), request);
    await perform(tasks, send.boundTo(environment), request);
    expect(queue.take()).toHaveLength(2);
    expect(await outboundsIn(queryable)).toEqual([[hello.link, mailbox.link, 1000]]);
  });

  it("list nothing of an Outbound that another store recorded and then sent", async () => {
    const { tasks, queue, mailbox, environment } = await prepareSender();
    const request = encodeObject(send.requestSchema, {
      root: Reference.fromBlob(hello),
      mailbox: Reference.fromBlob(mailbox),
    });
    const { outbound } = (await perform(tasks, send.boundTo(environment), request)).result.data;
    queue.take();
    await perform(
      tasks,
      send.boundTo(environment),
      encodeObject(send.requestSchema, { root: outbound, mailbox: request.data.mailbox }),
    );

    const receiver = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
    const receiverTasks = tasksAt(receiver);
    const received = (await bob.open(queue.takeOne())).rootOver(await receiverTasks.reading());
    await receiverTasks.run(new ReceiveBundleTask(received));
    expect(
      new DataObject(await (await receiver.store.snapshot()).readObject(outbound.link), outboundSchema).data.bundle
        .link,
    ).toBe(hello.link);
    expect(await outboundsIn(receiver)).toEqual([]);
  });

  it("list nothing of a send that the mailbox turned back", async () => {
    const { queryable, tasks, queue, mailbox, environment } = await prepareSender();
    queue.turnBack("gone");
    const request = encodeObject(send.requestSchema, {
      root: Reference.fromBlob(hello),
      mailbox: Reference.fromBlob(mailbox),
    });
    await expect(perform(tasks, send.boundTo(environment), request)).rejects.toThrow(UndeliveredMessage);
    expect(await outboundsIn(queryable)).toEqual([]);
  });
});
