import { encodeObject, LinkValue, readObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { perform, ReceiveBundleTask, SqliteBackend, Store, Tasks } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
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
  const store = new Store(new SqliteBackend(nodeDatabases()));
  const queue = network.queue();
  const mailbox = queue.mailbox(bob.publicKey);
  await tasksAt(store).run(new ReceiveBundleTask(mailbox));
  await store.commit({ roots: [hello.link], blobs: [hello.bytes, ...note.blobs] });
  const environment = { transports: [network.transport] };
  return { store, tasks: new Tasks(store, () => 1000), queue, mailbox, environment };
}

describe("Send", () => {
  it("sends the closure of the root to the mailbox, and gives the Outbound of it at the time of its task", async () => {
    const { store, tasks, queue, mailbox, environment } = await prepareSender();
    const request = { root: new LinkValue(hello.link), mailbox: new LinkValue(mailbox.link) };

    const { result } = await perform(tasks, send, request, environment);
    expect((await readObject(store, result.data.outbound.link, outboundSchema)).data).toEqual({
      bundle: new LinkValue(hello.link),
      mailbox: new LinkValue(mailbox.link),
      at: 1000,
    });
    const bundle = await bob.open(queue.takeOne());
    expect(bundle.link).toBe(hello.link);
    expect(new Set(bundle.blobs())).toEqual(new Set((await store.closure(hello.link)).values()));
  });

  it("commits the Outbound it gives, and nothing else", async () => {
    const { store, tasks, mailbox, environment } = await prepareSender();
    const recordedBefore = await recordedIn(store);

    const { result, commits } = await perform(
      tasks,
      send,
      { root: new LinkValue(hello.link), mailbox: new LinkValue(mailbox.link) },
      environment,
    );
    expect(commits).toEqual([result.data.outbound.link]);
    expect(await recordedIn(store)).toEqual([...recordedBefore, ...commits]);
  });

  it("fails as the transport does when the mailbox turns back what it sends, and records nothing", async () => {
    const { store, tasks, queue, mailbox, environment } = await prepareSender();
    queue.turnBack("gone");
    const recordedBefore = await recordedIn(store);

    const sending = perform(
      tasks,
      send,
      { root: new LinkValue(hello.link), mailbox: new LinkValue(mailbox.link) },
      environment,
    );
    await expect(sending).rejects.toThrow(UndeliveredMessage);
    await expect(sending).rejects.toMatchObject({ kind: "gone" });
    expect(await recordedIn(store)).toEqual(recordedBefore);
  });

  it("says that its mailbox takes a Mailbox, and says no schema for its root", () => {
    expect(send.targetSchemas).toEqual({ mailbox: mailboxSchema });
  });

  it("fails for a request whose mailbox is not a Mailbox, and sends and records nothing", async () => {
    const { store, tasks, queue, environment } = await prepareSender();
    const recordedBefore = await recordedIn(store);

    const request = send.requestSchema.validate({
      root: new LinkValue(hello.link),
      mailbox: new LinkValue(hello.link),
    });
    await expect(perform(tasks, send, request, environment)).rejects.toThrow(mailboxSchema.link);
    expect(queue.take()).toEqual([]);
    expect(await recordedIn(store)).toEqual(recordedBefore);
  });
});

describe("the recorded Outbounds of a store", () => {
  async function outboundsIn(store: Store) {
    const listed: [bundle: unknown, mailbox: unknown, at: number][] = [];
    for await (const { data } of recordedOutbounds.boundTo(await store.snapshot()).orderedBy("at"))
      listed.push([data.bundle.link, data.mailbox.link, data.at]);
    return listed;
  }

  it("list the root, the mailbox and the time of each Outbound that the store recorded", async () => {
    const { store, tasks, mailbox, environment } = await prepareSender();
    const request = { root: new LinkValue(hello.link), mailbox: new LinkValue(mailbox.link) };
    expect(await outboundsIn(store)).toEqual([]);

    await perform(tasks, send, request, environment);
    expect(await outboundsIn(store)).toEqual([[hello.link, mailbox.link, 1000]]);

    await perform(new Tasks(store, () => 2000), send, request, environment);
    expect(await outboundsIn(store)).toEqual([
      [hello.link, mailbox.link, 1000],
      [hello.link, mailbox.link, 2000],
    ]);
  });

  it("list one Outbound of two sends of a root to a mailbox at the same time", async () => {
    const { store, tasks, queue, mailbox, environment } = await prepareSender();
    const request = { root: new LinkValue(hello.link), mailbox: new LinkValue(mailbox.link) };
    await perform(tasks, send, request, environment);
    await perform(tasks, send, request, environment);
    expect(queue.take()).toHaveLength(2);
    expect(await outboundsIn(store)).toEqual([[hello.link, mailbox.link, 1000]]);
  });

  it("list nothing of an Outbound that another store recorded and then sent", async () => {
    const { tasks, queue, mailbox, environment } = await prepareSender();
    const request = { root: new LinkValue(hello.link), mailbox: new LinkValue(mailbox.link) };
    const { outbound } = (await perform(tasks, send, request, environment)).result.data;
    queue.take();
    await perform(tasks, send, { root: outbound, mailbox: request.mailbox }, environment);

    const receiver = new Store(new SqliteBackend(nodeDatabases()));
    await tasksAt(receiver).run(new ReceiveBundleTask(await bob.open(queue.takeOne())));
    expect((await readObject(receiver, outbound.link, outboundSchema)).data.bundle.link).toBe(hello.link);
    expect(await outboundsIn(receiver)).toEqual([]);
  });

  it("list nothing of a send that the mailbox turned back", async () => {
    const { store, tasks, queue, mailbox, environment } = await prepareSender();
    queue.turnBack("gone");
    const request = { root: new LinkValue(hello.link), mailbox: new LinkValue(mailbox.link) };
    await expect(perform(tasks, send, request, environment)).rejects.toThrow(UndeliveredMessage);
    expect(await outboundsIn(store)).toEqual([]);
  });
});
