import { type App, Client, listedAction, Runtime } from "@estoc/app";
import { type Channel, portChannel } from "@estoc/channel";
import { heldMailboxKeys, MailboxKey, mailboxSchema, Post, type Transport } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { Closure, DataObject, encodeObject, type Link, objectFitting } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { inboundSchema, Tasks } from "@estoc/task";
import { describe, expect, it, onTestFinished } from "vitest";
import { readRows } from "../../../query/test/read-rows.ts";
import { statementLinksIn } from "../../../record/test/statements-read.ts";
import { fetchMailboxOffer, openInbox, receiveArrivals } from "../../src/index.ts";
import type { Mailboxes } from "../../src/mailboxes.ts";
import { memoryCarrier, memoryQueryable, startServer } from "../fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const note = encodeObject(noteSchema, { text: "hello, Alice" });
const laterNote = encodeObject(noteSchema, { text: "hello again, Alice" });

const app: App = {
  lists: [],
  actions: [listedAction(fetchMailboxOffer), listedAction(openInbox)],
  triggers: [receiveArrivals],
  functions: [],
};

// why: the channel of a mailbox is opened again a second after it closed.
const PAST_REOPEN_DELAY_MILLISECONDS = 1500;
const pastReopening = { timeout: 5000 };

/** why: the carrier closes the first channels that open, as where it or the network fails. */
async function startCarrier({ closedChannelCount = 0 } = {}) {
  let channelsLeftToClose = closedChannelCount;
  let channelCount = 0;
  const channels = new Set<Channel>();
  let run: ReturnType<typeof memoryCarrier> | undefined;
  const server = await startServer(
    async (request) => {
      if (run === undefined) throw new Error("the carrier is asked before it is loaded");
      return run.carrier.fetch(request);
    },
    async (pathname) => {
      const service = await run?.carrier.channelServiceAt(pathname);
      if (service === undefined) return service;
      channelCount += 1;
      if (channelsLeftToClose > 0) {
        channelsLeftToClose -= 1;
        return async (channel) => channel.close();
      }
      return (channel) => {
        channels.add(channel);
        return service(channel);
      };
    },
  );
  run = memoryCarrier({ origin: server.origin });
  return {
    mailboxes: run.mailboxes,
    origin: server.origin,
    channelCount: () => channelCount,
    closeChannels() {
      for (const channel of channels) channel.close();
    },
  };
}

async function receiverAt(origin: string, backend = new BlobsBackend(nodeMemoryDatabase())) {
  const queryable = memoryQueryable(backend);
  const { port1, port2 } = new MessageChannel();
  const runtime = new Runtime(queryable, app);
  const served = runtime.serve(portChannel(port2));
  const channel = portChannel(port1);
  onTestFinished(async () => {
    channel.close();
    await served;
  });
  const client = new Client(channel);
  const { result } = await client.perform(fetchMailboxOffer, { origin });
  const mailboxOffer = await result.readLinkedBlob(result.data.mailboxOffer.link);
  return {
    queryable,
    openInbox: async () => (await client.perform(openInbox, { offer: mailboxOffer })).result.data.mailbox.link,
    runTriggers() {
      const controller = new AbortController();
      const triggerRun = runtime.runTriggers(controller.signal);
      const stop = async () => {
        controller.abort();
        await triggerRun;
      };
      onTestFinished(stop);
      return { stop };
    },
  };
}

async function urlOf(queryable: Queryable, mailbox: Link<DataObject<typeof mailboxSchema>>): Promise<URL> {
  const { transport } = new DataObject(await (await queryable.store.snapshot()).readObject(mailbox), mailboxSchema)
    .data;
  return new URL(
    new DataObject(await (await queryable.store.snapshot()).readObject(transport.link), httpTransport.schema).data.url,
  );
}

async function sendNote(queryable: Queryable, mailbox: Link<DataObject<typeof mailboxSchema>>, sentNote = note) {
  const post = new Post(new Tasks(memoryQueryable(), Date.now), { transports: [httpTransport] });
  const snapshot = await queryable.store.snapshot();
  const { root } = await Closure.readFrom(await snapshot.readObject(mailbox));
  await (await post.outbox(new DataObject(root, mailboxSchema))).send(sentNote);
}

async function waitingCountAt(
  mailboxes: Mailboxes,
  queryable: Queryable,
  mailbox: Link<DataObject<typeof mailboxSchema>>,
) {
  return (await mailboxes.waitingCiphertexts((await urlOf(queryable, mailbox)).pathname.slice(1), 0)).length;
}

async function inboundCountOf(queryable: Queryable, bundle: Link<unknown>): Promise<number> {
  let count = 0;
  for (const statement of await statementLinksIn(queryable)) {
    const inbound = await objectFitting(await (await queryable.store.snapshot()).readObject(statement), inboundSchema);
    if (inbound?.data.bundle.link === bundle) count += 1;
  }
  return count;
}

describe("the trigger that receives the arrivals at the mailboxes that a carrier opened", () => {
  it("has what waits at a mailbox received as it starts, and leaves none of it at the carrier", async () => {
    const { origin, mailboxes } = await startCarrier();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    await sendNote(queryable, mailbox);
    await sendNote(queryable, mailbox, laterNote);
    expect(await waitingCountAt(mailboxes, queryable, mailbox)).toBe(2);

    runTriggers();
    await expect.poll(() => waitingCountAt(mailboxes, queryable, mailbox)).toBe(0);
    for (const { link, bytes } of [note, laterNote]) expect(await queryable.store.get(link)).toMatchObject({ bytes });
  });

  it("has what comes to wait at a mailbox while it runs received", async () => {
    const { origin, mailboxes } = await startCarrier();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    runTriggers();
    await sendNote(queryable, mailbox);
    await expect.poll(() => queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });

    await sendNote(queryable, mailbox, laterNote);
    await expect.poll(() => queryable.store.get(laterNote.link)).toMatchObject({ bytes: laterNote.bytes });
    await expect.poll(() => waitingCountAt(mailboxes, queryable, mailbox)).toBe(0);
  });

  it("has what comes to wait at a mailbox that was opened after it started received", async () => {
    const { origin } = await startCarrier();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    runTriggers();
    const mailbox = await openInbox();

    await sendNote(queryable, mailbox);
    await expect.poll(() => queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
  });

  it("receives at each mailbox that a carrier opened, and opens one channel for each", async () => {
    const { origin, mailboxes, channelCount } = await startCarrier();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    const [first, second] = [await openInbox(), await openInbox()];
    runTriggers();

    await sendNote(queryable, first);
    await sendNote(queryable, second, laterNote);
    await expect.poll(() => queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    await expect.poll(() => queryable.store.get(laterNote.link)).toMatchObject({ bytes: laterNote.bytes });
    for (const mailbox of [first, second])
      await expect.poll(() => waitingCountAt(mailboxes, queryable, mailbox)).toBe(0);
    expect(channelCount()).toBe(2);
  });

  it("passes over a mailbox whose transport is not HTTP", async () => {
    const { origin, channelCount } = await startCarrier();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    const queueSchema = schema("Queue transport", { name: string() });
    const queueTransport: Transport<typeof queueSchema> = {
      schema: queueSchema,
      routeTo: () => ({ deliver: async () => {} }),
    };
    const post = new Post(new Tasks(queryable, Date.now), { transports: [queueTransport] });
    await post.openInbox(await MailboxKey.generate(), encodeObject(queueSchema, { name: "elsewhere" }));
    const mailbox = await openInbox();
    runTriggers();

    await sendNote(queryable, mailbox);
    await expect.poll(() => queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect(channelCount()).toBe(1);
  });

  it("is done with what does not open with the key of the mailbox, which leaves no record", async () => {
    const { origin, mailboxes } = await startCarrier();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    const recordedBefore = await statementLinksIn(queryable);
    const response = await fetch(await urlOf(queryable, mailbox), { method: "POST", body: new Uint8Array(64) });
    expect(response.status).toBe(204);

    runTriggers();
    await expect.poll(() => waitingCountAt(mailboxes, queryable, mailbox)).toBe(0);
    expect(await statementLinksIn(queryable)).toEqual(recordedBefore);
  });

  it("leaves at the carrier what the store fails to take, and has it received once the store takes it", async () => {
    let isDiskFull = false;
    let refusedPutCount = 0;
    const backend = new (class extends BlobsBackend {
      override put(...given: Parameters<BlobsBackend["put"]>): Promise<number> {
        if (!isDiskFull) return super.put(...given);
        refusedPutCount += 1;
        return Promise.reject(new Error("the disk is full"));
      }
    })(nodeMemoryDatabase());
    const { origin, mailboxes } = await startCarrier();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin, backend);
    const mailbox = await openInbox();
    runTriggers();

    isDiskFull = true;
    await sendNote(queryable, mailbox);
    await expect.poll(() => refusedPutCount).toBeGreaterThan(0);
    expect(await waitingCountAt(mailboxes, queryable, mailbox)).toBe(1);
    isDiskFull = false;
    await expect.poll(() => queryable.store.get(note.link), pastReopening).toMatchObject({ bytes: note.bytes });
    await expect.poll(() => waitingCountAt(mailboxes, queryable, mailbox)).toBe(0);
  });

  // why: the Mailbox Keys are listed in an order that the test does not choose, so each mailbox is the unreadable one
  // in turn, and one of the two is listed before the mailbox that is to keep receiving.
  it.each(
    (["mailbox", "key"] as const).flatMap((unreadableField) =>
      (["before", "after"] as const).map((opened) => ({ unreadableField, opened })),
    ),
  )(
    "keeps receiving at a mailbox while the $unreadableField of the one opened $opened it cannot be read, and receives at that one once it can",
    async ({ unreadableField, opened }) => {
      let unreadableBlob: Link<unknown> | undefined;
      let refusedReadCount = 0;
      const backend = new (class extends BlobsBackend {
        override hasAtRevision(...[revision, link]: Parameters<BlobsBackend["hasAtRevision"]>): Promise<boolean> {
          if (link !== unreadableBlob) return super.hasAtRevision(revision, link);
          refusedReadCount += 1;
          return Promise.reject(new Error("the disk does not answer"));
        }
      })(nodeMemoryDatabase());
      const { origin, mailboxes } = await startCarrier();
      const { queryable, openInbox, runTriggers } = await receiverAt(origin, backend);
      const inOrderOpened = [await openInbox(), await openInbox()] as const;
      const [unreadable, readable] = opened === "before" ? inOrderOpened : inOrderOpened.toReversed();
      // why: a table reads each blob that it is filled with, so the Mailbox Keys are read before the reads fail.
      const heldKeys = await readRows(
        new QueryableSnapshot(queryable, await queryable.store.snapshot()),
        heldMailboxKeys,
      );
      unreadableBlob = heldKeys.find(({ data }) => data.mailbox.link === unreadable)?.data[unreadableField].link;
      expect(unreadableBlob).toBeDefined();
      runTriggers();

      await sendNote(queryable, readable);
      await expect.poll(() => waitingCountAt(mailboxes, queryable, readable)).toBe(0);
      await expect.poll(() => refusedReadCount).toBeGreaterThan(0);
      unreadableBlob = undefined;
      await sendNote(queryable, unreadable, laterNote);
      await expect
        .poll(() => queryable.store.get(laterNote.link), pastReopening)
        .toMatchObject({ bytes: laterNote.bytes });
    },
  );

  it("reads the Mailbox Keys again once a read of them failed, and has what waits received", async () => {
    let readsLeftToRefuse = 0;
    const database = nodeMemoryDatabase();
    const backend = new BlobsBackend({
      open() {
        const connection = database.open();
        return {
          run(statement, values) {
            if (readsLeftToRefuse === 0 || !statement.includes("tables.")) return connection.run(statement, values);
            readsLeftToRefuse -= 1;
            throw new Error("the disk does not answer");
          },
          attach: (schemaName, attached) => connection.attach(schemaName, attached),
          defineFunctionNamed: (name, resultOf) => connection.defineFunctionNamed(name, resultOf),
          get isInTransaction() {
            return connection.isInTransaction;
          },
          close: () => connection.close(),
        };
      },
    });
    const { origin } = await startCarrier();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin, backend);
    const mailbox = await openInbox();
    await sendNote(queryable, mailbox);

    readsLeftToRefuse = 1;
    runTriggers();
    await expect.poll(() => readsLeftToRefuse).toBe(0);
    expect(await queryable.store.get(note.link)).toBeUndefined();
    await expect.poll(() => queryable.store.get(note.link), pastReopening).toMatchObject({ bytes: note.bytes });
  });

  it("has what it was receiving as the channel closed handed over again on the channel it opens after, which leaves none of it at the carrier", async () => {
    const taking = Promise.withResolvers<void>();
    let isHeld = false;
    let heldPutCount = 0;
    const backend = new (class extends BlobsBackend {
      override async put(...given: Parameters<BlobsBackend["put"]>): Promise<number> {
        if (isHeld) {
          heldPutCount += 1;
          await taking.promise;
        }
        return super.put(...given);
      }
    })(nodeMemoryDatabase());
    const { origin, mailboxes, channelCount, closeChannels } = await startCarrier();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin, backend);
    const mailbox = await openInbox();
    await sendNote(queryable, mailbox);

    isHeld = true;
    runTriggers();
    await expect.poll(() => heldPutCount).toBe(1);
    closeChannels();
    await new Promise((resolve) => setTimeout(resolve, PAST_REOPEN_DELAY_MILLISECONDS));
    expect(channelCount()).toBe(1);
    taking.resolve();
    await expect.poll(channelCount, pastReopening).toBe(2);
    await expect.poll(() => waitingCountAt(mailboxes, queryable, mailbox)).toBe(0);
    expect(await inboundCountOf(queryable, note.link)).toBe(2);
  });

  it("opens the channel of a mailbox again once it closed, and has what waits received", async () => {
    const { origin, channelCount } = await startCarrier({ closedChannelCount: 1 });
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    await sendNote(queryable, mailbox);

    runTriggers();
    await expect.poll(() => queryable.store.get(note.link), pastReopening).toMatchObject({ bytes: note.bytes });
    expect(channelCount()).toBe(2);
  });

  it("ends once its signal aborts, and leaves at the carrier what comes to wait after", async () => {
    const { origin, mailboxes, channelCount } = await startCarrier();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    const { stop } = runTriggers();
    await sendNote(queryable, mailbox);
    await expect.poll(() => queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    await expect.poll(() => waitingCountAt(mailboxes, queryable, mailbox)).toBe(0);

    await stop();
    await sendNote(queryable, mailbox, laterNote);
    expect(await waitingCountAt(mailboxes, queryable, mailbox)).toBe(1);
    expect(await queryable.store.get(laterNote.link)).toBeUndefined();
    expect(channelCount()).toBe(1);
  });
});
