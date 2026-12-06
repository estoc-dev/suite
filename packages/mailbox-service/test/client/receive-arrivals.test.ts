import { type App, Client, listedAction, Runtime } from "@estoc/app";
import { type Channel, portChannel } from "@estoc/channel";
import { type MailboxData, mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { type EncodedObject, encodeObject, type Link, LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { schema, string } from "@estoc/schema";
import {
  arrivalFunctions,
  inboundSchema,
  recordedStatements,
  SqliteBackend,
  type Store,
  Tasks,
  type Transaction,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  acceptAccountOffer,
  accountOfferSchema,
  fetchService,
  mailboxOfferSchema,
  mailboxServiceFunctions,
  openInbox,
  receiveArrivals,
} from "../../src/index.ts";
import type { Mailboxes } from "../../src/mailboxes.ts";
import { ARRIVALS_SUFFIX } from "../../src/pickup-calls.ts";
import { memoryService, memoryStore, serviceRoot, startServer, terms } from "../fixtures.ts";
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
  functions: [...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions],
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

async function receiverAt(origin: string, backend = new SqliteBackend(nodeDatabases())) {
  const { store, signedIdentity } = await personWithRootSecretKey(memoryStore(backend));
  const { port1, port2 } = new MessageChannel();
  onTestFinished(() => port1.close());
  const runtime = new Runtime(store, app);
  void runtime.serve(portChannel(port2));
  const client = new Client(portChannel(port1));
  const actor = new LinkValue(signedIdentity.link);
  await client.perform(fetchService, { origin });
  await client.perform(acceptAccountOffer, { actor, offer: accountOffer });
  return {
    store,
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

async function sendUrlOf(store: Store, mailbox: Link<EncodedObject<MailboxData>>): Promise<URL> {
  const { transport } = (await readObject(store, mailbox, mailboxSchema)).data;
  return new URL((await readObject(store, transport.link, httpTransport.schema)).data.url);
}

async function sendNote(store: Store, mailbox: Link<EncodedObject<MailboxData>>, sentNote = note) {
  const sender = memoryStore();
  await sender.commit({
    roots: [mailbox, sentNote.link],
    blobs: [...(await store.closure(mailbox)).values(), sentNote.bytes, ...noteSchema.blobs],
  });
  const post = new Post(new Tasks(sender, Date.now), { transports: [httpTransport] });
  await (await post.outbox(mailbox)).send(sentNote.link);
}

async function waitingCountAt(mailboxes: Mailboxes, store: Store, mailbox: Link<EncodedObject<MailboxData>>) {
  let count = 0;
  for await (const _ of mailboxes.queue((await sendUrlOf(store, mailbox)).pathname.slice(1), 0)) count += 1;
  return count;
}

const statementsIn = async (store: Store) => recordedStatements.boundTo(await store.snapshot()).members();

async function inboundCountOf(store: Store, bundle: Link<unknown>): Promise<number> {
  let count = 0;
  for (const statement of await statementsIn(store)) {
    const inbound = await readObjectNaming(store, statement, inboundSchema);
    if (inbound?.data.bundle.link === bundle) count += 1;
  }
  return count;
}

describe("the trigger that receives the arrivals at the mailboxes that a service opened", () => {
  it("has what waits at a mailbox received as it starts, and leaves none of it at the service", async () => {
    const { origin, mailboxes } = await startService();
    const { store, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    await sendNote(store, mailbox);
    await sendNote(store, mailbox, laterNote);
    expect(await waitingCountAt(mailboxes, store, mailbox)).toBe(2);

    runTriggers();
    await expect.poll(() => waitingCountAt(mailboxes, store, mailbox)).toBe(0);
    for (const { link, bytes } of [note, laterNote]) expect(await store.get(link)).toEqual(bytes);
  });

  it("has what comes to wait at a mailbox while it runs received", async () => {
    const { origin, mailboxes } = await startService();
    const { store, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    runTriggers();
    await sendNote(store, mailbox);
    await expect.poll(() => store.get(note.link)).toEqual(note.bytes);

    await sendNote(store, mailbox, laterNote);
    await expect.poll(() => store.get(laterNote.link)).toEqual(laterNote.bytes);
    await expect.poll(() => waitingCountAt(mailboxes, store, mailbox)).toBe(0);
  });

  it("has what comes to wait at a mailbox that was opened after it started received", async () => {
    const { origin } = await startService();
    const { store, openInbox, runTriggers } = await receiverAt(origin);
    runTriggers();
    const mailbox = await openInbox();

    await sendNote(store, mailbox);
    await expect.poll(() => store.get(note.link)).toEqual(note.bytes);
  });

  it("receives at each mailbox that a service opened, and opens one channel of arrivals for each", async () => {
    const { origin, mailboxes, arrivalChannelCount } = await startService();
    const { store, openInbox, runTriggers } = await receiverAt(origin);
    const [first, second] = [await openInbox(), await openInbox()];
    runTriggers();

    await sendNote(store, first);
    await sendNote(store, second, laterNote);
    await expect.poll(() => store.get(note.link)).toEqual(note.bytes);
    await expect.poll(() => store.get(laterNote.link)).toEqual(laterNote.bytes);
    for (const mailbox of [first, second]) await expect.poll(() => waitingCountAt(mailboxes, store, mailbox)).toBe(0);
    expect(arrivalChannelCount()).toBe(2);
  });

  it("passes over a mailbox whose key the store holds with no record of a service opening it", async () => {
    const { origin, arrivalChannelCount } = await startService();
    const { store, openInbox, runTriggers } = await receiverAt(origin);
    const elsewhere = encodeObject(httpTransport.schema, { url: `https://elsewhere.example/${"1".repeat(32)}` });
    await new Post(new Tasks(store, Date.now), { transports: [httpTransport] }).openInbox(() => elsewhere);
    const mailbox = await openInbox();
    runTriggers();

    await sendNote(store, mailbox);
    await expect.poll(() => store.get(note.link)).toEqual(note.bytes);
    expect(arrivalChannelCount()).toBe(1);
  });

  it("is done with what does not open with the key of the mailbox, which leaves no record", async () => {
    const { origin, mailboxes } = await startService();
    const { store, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    const recordedBefore = await statementsIn(store);
    const response = await fetch(await sendUrlOf(store, mailbox), { method: "POST", body: new Uint8Array(64) });
    expect(response.status).toBe(204);

    runTriggers();
    await expect.poll(() => waitingCountAt(mailboxes, store, mailbox)).toBe(0);
    expect(await statementsIn(store)).toEqual(recordedBefore);
  });

  it("leaves at the service what the store fails to take, and has it received once the store takes it", async () => {
    let isDiskFull = false;
    let refusedPutCount = 0;
    const backend = new (class extends SqliteBackend {
      override put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<number> {
        if (!isDiskFull) return super.put(blobs);
        refusedPutCount += 1;
        return Promise.reject(new Error("the disk is full"));
      }
    })(nodeDatabases());
    const { origin, mailboxes } = await startService();
    const { store, openInbox, runTriggers } = await receiverAt(origin, backend);
    const mailbox = await openInbox();
    runTriggers();

    isDiskFull = true;
    await sendNote(store, mailbox);
    await expect.poll(() => refusedPutCount).toBeGreaterThan(0);
    expect(await waitingCountAt(mailboxes, store, mailbox)).toBe(1);
    isDiskFull = false;
    await expect.poll(() => store.get(note.link), pastReopening).toEqual(note.bytes);
    await expect.poll(() => waitingCountAt(mailboxes, store, mailbox)).toBe(0);
  });

  it("keeps receiving at a mailbox while the reads of another fail, and receives at that one once they do not", async () => {
    let unreadableMailbox: Link<unknown> | undefined;
    let refusedReadCount = 0;
    const backend = new (class extends SqliteBackend {
      override hasAmong(...[link, members]: Parameters<SqliteBackend["hasAmong"]>): Promise<boolean> {
        if (link !== unreadableMailbox) return super.hasAmong(link, members);
        refusedReadCount += 1;
        return Promise.reject(new Error("the disk does not answer"));
      }
    })(nodeDatabases());
    const { origin, mailboxes } = await startService();
    const { store, openInbox, runTriggers } = await receiverAt(origin, backend);
    const [first, second] = [await openInbox(), await openInbox()];
    unreadableMailbox = second;
    runTriggers();

    await sendNote(store, first);
    await expect.poll(() => waitingCountAt(mailboxes, store, first)).toBe(0);
    await expect.poll(() => refusedReadCount).toBeGreaterThan(0);
    unreadableMailbox = undefined;
    await sendNote(store, second, laterNote);
    await expect.poll(() => store.get(laterNote.link), pastReopening).toEqual(laterNote.bytes);
  });

  it("reads the Mailbox Keys again once a read of them failed, and has what waits received", async () => {
    let readsLeftToRefuse = 0;
    const backend = new (class extends SqliteBackend {
      override transact<T>(work: (transaction: Transaction) => Promise<T>): Promise<T> {
        return super.transact((transaction) => {
          const objectsOf: Transaction["objectsOf"] = (query) => {
            if (readsLeftToRefuse === 0) return transaction.objectsOf(query);
            readsLeftToRefuse -= 1;
            return Promise.reject(new Error("the disk does not answer"));
          };
          return work(
            new Proxy(transaction, {
              get: (target, name) => (name === "objectsOf" ? objectsOf : Reflect.get(target, name).bind(target)),
            }),
          );
        });
      }
    })(nodeDatabases());
    const { origin } = await startService();
    const { store, openInbox, runTriggers } = await receiverAt(origin, backend);
    const mailbox = await openInbox();
    await sendNote(store, mailbox);

    readsLeftToRefuse = 1;
    runTriggers();
    await expect.poll(() => readsLeftToRefuse).toBe(0);
    expect(await store.get(note.link)).toBeUndefined();
    await expect.poll(() => store.get(note.link), pastReopening).toEqual(note.bytes);
  });

  it("has what it was receiving received and dropped, once, though the channel of the arrivals closed meanwhile", async () => {
    const taking = Promise.withResolvers<void>();
    let isHeld = false;
    let heldPutCount = 0;
    const backend = new (class extends SqliteBackend {
      override async put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<number> {
        if (isHeld) {
          heldPutCount += 1;
          await taking.promise;
        }
        return super.put(blobs);
      }
    })(nodeDatabases());
    const { origin, mailboxes, arrivalChannelCount, closeArrivalChannels } = await startService();
    const { store, openInbox, runTriggers } = await receiverAt(origin, backend);
    const mailbox = await openInbox();
    await sendNote(store, mailbox);

    isHeld = true;
    runTriggers();
    await expect.poll(() => heldPutCount).toBe(1);
    closeArrivalChannels();
    await new Promise((resolve) => setTimeout(resolve, PAST_REOPEN_DELAY_MILLISECONDS));
    expect(arrivalChannelCount()).toBe(1);
    taking.resolve();
    await expect.poll(arrivalChannelCount, pastReopening).toBe(2);
    await expect.poll(() => waitingCountAt(mailboxes, store, mailbox)).toBe(0);
    expect(await inboundCountOf(store, note.link)).toBe(1);
  });

  it("opens the channel of the arrivals at a mailbox again once it closed, and has what waits received", async () => {
    const { origin, arrivalChannelCount } = await startService({ closedArrivalChannelCount: 1 });
    const { store, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    await sendNote(store, mailbox);

    runTriggers();
    await expect.poll(() => store.get(note.link), pastReopening).toEqual(note.bytes);
    expect(arrivalChannelCount()).toBe(2);
  });

  it("ends once its signal aborts, and leaves at the service what comes to wait after", async () => {
    const { origin, mailboxes, arrivalChannelCount } = await startService();
    const { store, openInbox, runTriggers } = await receiverAt(origin);
    const mailbox = await openInbox();
    const { stop } = runTriggers();
    await sendNote(store, mailbox);
    await expect.poll(() => store.get(note.link)).toEqual(note.bytes);
    await expect.poll(() => waitingCountAt(mailboxes, store, mailbox)).toBe(0);

    await stop();
    await sendNote(store, mailbox, laterNote);
    expect(await waitingCountAt(mailboxes, store, mailbox)).toBe(1);
    expect(await store.get(laterNote.link)).toBeUndefined();
    expect(arrivalChannelCount()).toBe(1);
  });
});
