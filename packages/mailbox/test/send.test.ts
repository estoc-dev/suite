import { Closure, DataObject, encodeObject, LinkValue } from "@estoc/object";
import { ascending, type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import {
  MailboxKey,
  mailboxSchema,
  outboundSchema,
  recordedOutbounds,
  send,
  type Transport,
  UndeliveredMessage,
} from "../src/index.ts";
import { MemoryNetwork, transportSchema } from "./memory-network.ts";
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
  const environment = { transports: [network.transport] };
  return { queryable, host: new ActionHost(queryable, () => 1000), queue, mailbox, environment };
}

describe("Send", () => {
  it("sends the closure of the root to the mailbox, and gives the Outbound of it at the time that the clock gives", async () => {
    const { queryable, host, queue, mailbox, environment } = await prepareSender();
    const request = encodeObject(send.requestSchema, {
      root: hello,
      mailbox,
    });

    const { result } = await host.perform(send.boundTo(environment), request);
    expect(
      new DataObject(await (await queryable.store.readHead()).readObject(result.data.outbound.link), outboundSchema)
        .data,
    ).toEqual({
      bundle: new LinkValue(hello.link),
      mailbox: new LinkValue(mailbox.link),
      at: 1000,
    });
    const bundle = await bob.open(queue.takeOne());
    expect(bundle.root.link).toBe(hello.link);
    const { blobs } = await Closure.readFrom(await (await queryable.store.readHead()).readObject(hello.link));
    expect(new Set(bundle.blobs.map(({ link }) => link))).toEqual(new Set(blobs.keys()));
  });

  it("gives an Outbound at the time that the clock gives once the mailbox has taken the bundle", async () => {
    const { queryable, mailbox } = await prepareSender();
    let now = 1000;
    const slowTransport: Transport<typeof transportSchema> = {
      schema: transportSchema,
      routeTo: () => ({
        deliver: async () => {
          now = 2000;
        },
      }),
    };

    const { result } = await new ActionHost(queryable, () => now).perform(
      send.boundTo({ transports: [slowTransport] }),
      encodeObject(send.requestSchema, { root: hello, mailbox }),
    );
    const outbound = await result.readLinkedObject(result.data.outbound.link);
    expect(new DataObject(outbound, outboundSchema).data.at).toBe(2000);
  });

  it("commits the Outbound it gives, and nothing else", async () => {
    const { queryable, host, mailbox, environment } = await prepareSender();
    const recordedBefore = await recordedIn(queryable);

    const { result, roots } = await host.perform(
      send.boundTo(environment),
      encodeObject(send.requestSchema, {
        root: hello,
        mailbox,
      }),
    );
    expect(linksOf(roots)).toEqual([result.data.outbound.link]);
    expect(await recordedIn(queryable)).toEqual([...recordedBefore, ...linksOf(roots)].sort());
  });

  it("fails as the transport does when the mailbox turns back what it sends, and records nothing", async () => {
    const { queryable, host, queue, mailbox, environment } = await prepareSender();
    queue.turnBack("gone");
    const recordedBefore = await recordedIn(queryable);

    const sending = host.perform(
      send.boundTo(environment),
      encodeObject(send.requestSchema, {
        root: hello,
        mailbox,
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
    const { queryable, host, queue, environment } = await prepareSender();
    const recordedBefore = await recordedIn(queryable);

    const request = encodeObjectLinkingAnywhere(send.requestSchema, { root: hello, mailbox: hello });
    await expect(host.perform(send.boundTo(environment), request)).rejects.toThrow(mailboxSchema.link);
    expect(queue.take()).toEqual([]);
    expect(await recordedIn(queryable)).toEqual(recordedBefore);
  });
});

describe("the recorded Outbounds of a store", () => {
  async function outboundsIn(queryable: Queryable) {
    const listed: [bundle: unknown, mailbox: unknown, at: number][] = [];
    for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
      recordedOutbounds.orderedBy(ascending("at")),
    ))
      listed.push([data.bundle.link, data.mailbox.link, data.at]);
    return listed;
  }

  it("list the root, the mailbox and the time of each Outbound that the store recorded", async () => {
    const { queryable, host, mailbox, environment } = await prepareSender();
    const request = encodeObject(send.requestSchema, {
      root: hello,
      mailbox,
    });
    expect(await outboundsIn(queryable)).toEqual([]);

    await host.perform(send.boundTo(environment), request);
    expect(await outboundsIn(queryable)).toEqual([[hello.link, mailbox.link, 1000]]);

    await new ActionHost(queryable, () => 2000).perform(send.boundTo(environment), request);
    expect(await outboundsIn(queryable)).toEqual([
      [hello.link, mailbox.link, 1000],
      [hello.link, mailbox.link, 2000],
    ]);
  });

  it("list one Outbound of two sends of a root to a mailbox at the same time", async () => {
    const { queryable, host, queue, mailbox, environment } = await prepareSender();
    const request = encodeObject(send.requestSchema, {
      root: hello,
      mailbox,
    });
    await host.perform(send.boundTo(environment), request);
    await host.perform(send.boundTo(environment), request);
    expect(queue.take()).toHaveLength(2);
    expect(await outboundsIn(queryable)).toEqual([[hello.link, mailbox.link, 1000]]);
  });

  it("list nothing of an Outbound that another store recorded and then sent", async () => {
    const { host, queue, mailbox, environment } = await prepareSender();
    const request = encodeObject(send.requestSchema, {
      root: hello,
      mailbox,
    });
    const { result } = await host.perform(send.boundTo(environment), request);
    const outbound = await result.readLinkedBlob(result.data.outbound.link);
    queue.take();
    await host.perform(send.boundTo(environment), encodeObject(send.requestSchema, { root: outbound, mailbox }));

    const receiver = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
    const receiverHost = hostAt(receiver);
    await receiveBundle(receiverHost, await bob.open(queue.takeOne()));
    expect(
      new DataObject(await (await receiver.store.readHead()).readObject(outbound.link), outboundSchema).data.bundle
        .link,
    ).toBe(hello.link);
    expect(await outboundsIn(receiver)).toEqual([]);
  });

  it("list nothing of a send that the mailbox turned back", async () => {
    const { queryable, host, queue, mailbox, environment } = await prepareSender();
    queue.turnBack("gone");
    const request = encodeObject(send.requestSchema, {
      root: hello,
      mailbox,
    });
    await expect(host.perform(send.boundTo(environment), request)).rejects.toThrow(UndeliveredMessage);
    expect(await outboundsIn(queryable)).toEqual([]);
  });
});
