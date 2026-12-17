import { type App, Client, listedAction, Runtime } from "@estoc/app";
import { type Channel, portChannel } from "@estoc/channel";
import { type MailboxData, mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import {
  type Blob,
  type DataObject,
  encodeObject,
  type Link,
  LinkValue,
  readObject,
  readObjectNaming,
} from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { inboundSchema, Tasks } from "@estoc/task";
import { describe, expect, it, onTestFinished } from "vitest";
import { recordedStatementsIn } from "../../../query/test/links-read.ts";
import {
  acceptAccountOffer,
  accountOfferSchema,
  fetchService,
  mailboxOfferSchema,
  openInbox,
  receiveArrivals,
} from "../../src/index.ts";
import type { Mailboxes } from "../../src/mailboxes.ts";
import { ARRIVALS_SUFFIX } from "../../src/pickup-calls.ts";
import { memoryQueryable, memoryService, serviceRoot, startServer, terms } from "../fixtures.ts";
import { personWithRootSecretKey } from "./fixtures.ts";

const accountOffer = new LinkValue(
  encodeObject(accountOfferSchema, { identity: new LinkValue(serviceRoot.link) }).link,
);
const mailboxOffer = new LinkValue(
  encodeObject(mailboxOfferSchema, { identity: new LinkValue(serviceRoot.link), ...terms }).link,
);
const noteSchema = schema("Note", { text: string() });
const note = encodeObject(noteSchema, { text: "hello, Alice" });
const laterNote = encodeObject(noteSchema, { text: "hello again, Alice" });

const app: App = {
  lists: [],
  actions: [listedAction(fetchService), listedAction(acceptAccountOffer), listedAction(openInbox)],
  triggers: [receiveArrivals],
  functions: peopleFunctions,
};

// why: the channel of the arrivals is opened again a second after it closed.
const PAST_REOPEN_DELAY_MILLISECONDS = 1500;
const pastReopening = { timeout: 5000 };

/** why: the service closes the first channels that open for arrivals, as where it or the network fails. */
async function startService({ closedArrivalChannelCount = 0 } = {}) {
  let channelsLeftToClose = closedArrivalChannelCount;
  let arrivalChannelCount = 0;
  const arrivalChannels = new Set<Channel>();
  let run: Awaited<ReturnType<typeof memoryService>> | undefined;
  const server = await startServer(
    async (request) => {
      if (run === undefined) throw new Error("the service is asked before it is loaded");
      return run.service.fetch(request);
    },
    async (pathname) => {
      if (pathname.endsWith(ARRIVALS_SUFFIX)) {
        arrivalChannelCount += 1;
        if (channelsLeftToClose > 0) {
          channelsLeftToClose -= 1;
          return async (channel) => channel.close();
        }
      }
      const service = await run?.service.channelServiceAt(pathname);
      if (service === undefined || !pathname.endsWith(ARRIVALS_SUFFIX)) return service;
      return (channel) => {
        arrivalChannels.add(channel);
        return service(channel);
      };
    },
  );
  run = await memoryService({ origin: server.origin });
  return {
    mailboxes: run.mailboxes,
    origin: server.origin,
    arrivalChannelCount: () => arrivalChannelCount,
    closeArrivalChannels() {
      for (const channel of arrivalChannels) channel.close();
    },
  };
}

async function receiverAt(origin: string, backend = new BlobsBackend(nodeDatabase())) {
  const { queryable, signedIdentity } = await personWithRootSecretKey(memoryQueryable(backend));
  const { port1, port2 } = new MessageChannel();
  const runtime = new Runtime(queryable, app);
  const served = runtime.serve(portChannel(port2));
  const channel = portChannel(port1);
  onTestFinished(async () => {
    channel.close();
    await served;
  });
  const client = new Client(channel);
  const actor = new LinkValue(signedIdentity.link);
  await client.perform(fetchService, { origin });
  await client.perform(acceptAccountOffer, { actor, offer: accountOffer });
  return {
    queryable,
    openInbox: async () => (await client.perform(openInbox, { actor, offer: mailboxOffer })).result.data.mailbox.link,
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

async function sendUrlOf(queryable: Queryable, mailbox: Link<DataObject<MailboxData>>): Promise<URL> {
  const { transport } = (await readObject(queryable.store, mailbox, mailboxSchema)).data;
  return new URL((await readObject(queryable.store, transport.link, httpTransport.schema)).data.url);
}

async function sendNote(queryable: Queryable, mailbox: Link<DataObject<MailboxData>>, sentNote = note) {
  const sender = memoryQueryable();
  await sender.store.commit({
    roots: [mailbox, sentNote.link],
    blobs: [...(await queryable.store.closure(mailbox)).blobs.values(), sentNote, ...noteSchema.blobs],
  });
  const post = new Post(new Tasks(sender, Date.now), { transports: [httpTransport] });
  await (await post.outbox(mailbox)).send(sentNote.link);
}

async function waitingCountAt(mailboxes: Mailboxes, queryable: Queryable, mailbox: Link<DataObject<MailboxData>>) {
  let count = 0;
  for await (const _ of mailboxes.queue((await sendUrlOf(queryable, mailbox)).pathname.slice(1), 0)) count += 1;
  return count;
}

async function inboundCountOf(queryable: Queryable, bundle: Link<unknown>): Promise<number> {
  let count = 0;
  for (const statement of await recordedStatementsIn(queryable)) {
    const inbound = await readObjectNaming(queryable.store, statement, inboundSchema);
    if (inbound?.data.bundle.link === bundle) count += 1;
  }
  return count;
}

describe("the trigger that receives the arrivals at the mailboxes that a service opened", () => {
  it("has what waits at a mailbox received as it starts, and leaves none of it at the service", async () => {
    const { origin, mailboxes } = await startService();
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
    const { origin, mailboxes } = await startService();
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
    const { origin } = await startService();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    runTriggers();
    const mailbox = await openInbox();

    await sendNote(queryable, mailbox);
    await expect.poll(() => queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
  });

  it("receives at each mailbox that a service opened, and opens one channel of arrivals for each", async () => {
    const { origin, mailboxes, arrivalChannelCount } = await startService();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    const [first, second] = [await openInbox(), await openInbox()];
    runTriggers();

    await sendNote(queryable, first);
    await sendNote(queryable, second, laterNote);
    await expect.poll(() => queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    await expect.poll(() => queryable.store.get(laterNote.link)).toMatchObject({ bytes: laterNote.bytes });
    for (const mailbox of [first, second])
      await expect.poll(() => waitingCountAt(mailboxes, queryable, mailbox)).toBe(0);
    expect(arrivalChannelCount()).toBe(2);
  });

  it("passes over a mailbox whose key the store holds with no record of a service opening it", async () => {
    const { origin, arrivalChannelCount } = await startService();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    const elsewhere = encodeObject(httpTransport.schema, { url: `https://elsewhere.example/${"1".repeat(32)}` });
    await new Post(new Tasks(queryable, Date.now), { transports: [httpTransport] }).openInbox(() => elsewhere);
    const mailbox = await openInbox();
    runTriggers();

    await sendNote(queryable, mailbox);
    await expect.poll(() => queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect(arrivalChannelCount()).toBe(1);
  });

  it("is done with what does not open with the key of the mailbox, which leaves no record", async () => {
    const { origin, mailboxes } = await startService();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    const recordedBefore = await recordedStatementsIn(queryable);
    const response = await fetch(await sendUrlOf(queryable, mailbox), { method: "POST", body: new Uint8Array(64) });
    expect(response.status).toBe(204);

    runTriggers();
    await expect.poll(() => waitingCountAt(mailboxes, queryable, mailbox)).toBe(0);
    expect(await recordedStatementsIn(queryable)).toEqual(recordedBefore);
  });

  it("leaves at the service what the store fails to take, and has it received once the store takes it", async () => {
    let isDiskFull = false;
    let refusedPutCount = 0;
    const backend = new (class extends BlobsBackend {
      override put(blobs: Iterable<Blob>): Promise<number> {
        if (!isDiskFull) return super.put(blobs);
        refusedPutCount += 1;
        return Promise.reject(new Error("the disk is full"));
      }
    })(nodeDatabase());
    const { origin, mailboxes } = await startService();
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

  it("keeps receiving at a mailbox while the reads of another fail, and receives at that one once they do not", async () => {
    let unreadableMailbox: Link<unknown> | undefined;
    let refusedReadCount = 0;
    const backend = new (class extends BlobsBackend {
      override hasAtRevision(...[revision, link]: Parameters<BlobsBackend["hasAtRevision"]>): Promise<boolean> {
        if (link !== unreadableMailbox) return super.hasAtRevision(revision, link);
        refusedReadCount += 1;
        return Promise.reject(new Error("the disk does not answer"));
      }
    })(nodeDatabase());
    const { origin, mailboxes } = await startService();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin, backend);
    const [first, second] = [await openInbox(), await openInbox()];
    unreadableMailbox = second;
    runTriggers();

    await sendNote(queryable, first);
    await expect.poll(() => waitingCountAt(mailboxes, queryable, first)).toBe(0);
    await expect.poll(() => refusedReadCount).toBeGreaterThan(0);
    unreadableMailbox = undefined;
    await sendNote(queryable, second, laterNote);
    await expect
      .poll(() => queryable.store.get(laterNote.link), pastReopening)
      .toMatchObject({ bytes: laterNote.bytes });
  });

  it("reads the Mailbox Keys again once a read of them failed, and has what waits received", async () => {
    let readsLeftToRefuse = 0;
    const database = nodeDatabase();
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
    const { origin } = await startService();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin, backend);
    const mailbox = await openInbox();
    await sendNote(queryable, mailbox);

    readsLeftToRefuse = 1;
    runTriggers();
    await expect.poll(() => readsLeftToRefuse).toBe(0);
    expect(await queryable.store.get(note.link)).toBeUndefined();
    await expect.poll(() => queryable.store.get(note.link), pastReopening).toMatchObject({ bytes: note.bytes });
  });

  it("has what it was receiving received and dropped, once, though the channel of the arrivals closed meanwhile", async () => {
    const taking = Promise.withResolvers<void>();
    let isHeld = false;
    let heldPutCount = 0;
    const backend = new (class extends BlobsBackend {
      override async put(blobs: Iterable<Blob>): Promise<number> {
        if (isHeld) {
          heldPutCount += 1;
          await taking.promise;
        }
        return super.put(blobs);
      }
    })(nodeDatabase());
    const { origin, mailboxes, arrivalChannelCount, closeArrivalChannels } = await startService();
    const { queryable, openInbox, runTriggers } = await receiverAt(origin, backend);
    const mailbox = await openInbox();
    await sendNote(queryable, mailbox);

    isHeld = true;
    runTriggers();
    await expect.poll(() => heldPutCount).toBe(1);
    closeArrivalChannels();
    await new Promise((resolve) => setTimeout(resolve, PAST_REOPEN_DELAY_MILLISECONDS));
    expect(arrivalChannelCount()).toBe(1);
    taking.resolve();
    await expect.poll(arrivalChannelCount, pastReopening).toBe(2);
    await expect.poll(() => waitingCountAt(mailboxes, queryable, mailbox)).toBe(0);
    expect(await inboundCountOf(queryable, note.link)).toBe(1);
  });

  it("opens the channel of the arrivals at a mailbox again once it closed, and has what waits received", async () => {
    const { origin, arrivalChannelCount } = await startService({ closedArrivalChannelCount: 1 });
    const { queryable, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    await sendNote(queryable, mailbox);

    runTriggers();
    await expect.poll(() => queryable.store.get(note.link), pastReopening).toMatchObject({ bytes: note.bytes });
    expect(arrivalChannelCount()).toBe(2);
  });

  it("ends once its signal aborts, and leaves at the service what comes to wait after", async () => {
    const { origin, mailboxes, arrivalChannelCount } = await startService();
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
    expect(arrivalChannelCount()).toBe(1);
  });
});
