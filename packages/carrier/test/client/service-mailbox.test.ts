import { getEventListeners, once } from "node:events";
import { connect, createServer } from "node:net";
import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import type { Signer } from "@estoc/identity";
import { type MailboxData, MailboxKey, mailboxSchema, Post, readMailboxKey } from "@estoc/mailbox";
import { httpTransport as http } from "@estoc/mailbox/http";
import { type DataObject, encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { ReceiveBundleTask, Tasks } from "@estoc/task";
import { hex } from "@scure/base";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import { serviceMailboxAt } from "../../src/client/service-mailbox.ts";
import {
  accountOfferSchema,
  mailboxAcknowledgementSchema,
  mailboxOfferSchema,
  mailboxRequestSchema,
} from "../../src/index.ts";
import type { Mailboxes } from "../../src/mailboxes.ts";
import type { Carrier } from "../../src/server.ts";
import {
  actorOf,
  actorSigningBy,
  type FixedActor,
  keys,
  memoryCarrier,
  memoryQueryable,
  publish,
  readingOf,
  serviceActor,
  serviceSigner,
  startCarrier,
  startServer,
  tasksAt,
  terms,
} from "../fixtures.ts";
import {
  alice,
  client,
  firstOffersOf,
  inboundRowsOf,
  keyOf,
  laptop,
  mailboxKey,
  mallory,
  openMailbox,
  phone,
  receiveAtMailbox,
  removeAgent,
  signedService,
  wallet,
  withAccount,
  writeMailbox,
} from "./fixtures.ts";

const postTo = (url: string, ciphertext: Uint8Array<ArrayBuffer>) => fetch(url, { method: "POST", body: ciphertext });

async function heldServiceMailbox(queryable: Queryable, mailbox: Link<DataObject<MailboxData>>) {
  const serviceMailbox = await serviceMailboxAt(mailbox, await readingOf(queryable));
  assert.exists(serviceMailbox);
  return serviceMailbox;
}

/** why: the signal aborts once the test finished, so no channel that a test leaves open outlives it. */
async function takeCiphertextsAt(
  queryable: Queryable,
  mailbox: Link<DataObject<MailboxData>>,
  {
    key = mailboxKey,
    take = async () => {},
  }: { key?: MailboxKey; take?: (ciphertext: Uint8Array) => Promise<void> } = {},
) {
  const serviceMailbox = await heldServiceMailbox(queryable, mailbox);
  const controller = new AbortController();
  onTestFinished(() => controller.abort());
  const taken: Uint8Array[] = [];
  const isDone = serviceMailbox.takeCiphertexts(
    key,
    async (ciphertext) => {
      taken.push(ciphertext);
      await take(ciphertext);
    },
    controller.signal,
  );
  return { taken, isDone, signal: controller.signal, abort: () => controller.abort() };
}

async function waitingAt(mailboxes: Mailboxes, sendUrl: string) {
  const ciphertexts: Uint8Array[] = [];
  for await (const ciphertext of mailboxes.queue(new URL(sendUrl).pathname.slice(1), 0)) ciphertexts.push(ciphertext);
  return ciphertexts;
}

const UNHELD_BYTE_COUNT = 1024;

/**
 * why: stands for a network that is slow: once it holds, what the carrier sends on a connection past the
 * first bytes waits here, so that a message of a socket is cut partway though the socket opened.
 */
async function startRelayTo(origin: string) {
  const release = Promise.withResolvers<void>();
  let isHolding = false;
  let heldConnectionCount = 0;
  const ends = new Set<{ destroy(): void }>();
  const relay = createServer((near) => {
    const far = connect(Number(new URL(origin).port), "127.0.0.1");
    for (const end of [near, far]) {
      ends.add(end);
      end.on("error", () => {});
    }
    near.pipe(far);
    void (async () => {
      let byteCountSinceHold = 0;
      for await (const data of far) {
        assert.instanceOf(data, Buffer);
        const unheldByteCount = isHolding ? Math.max(0, UNHELD_BYTE_COUNT - byteCountSinceHold) : data.length;
        near.write(data.subarray(0, unheldByteCount));
        if (isHolding) byteCountSinceHold += data.length;
        if (unheldByteCount < data.length) {
          heldConnectionCount += 1;
          await release.promise;
          near.write(data.subarray(unheldByteCount));
        }
      }
      near.end();
    })().catch(() => {});
  });
  await once(relay.listen(0, "127.0.0.1"), "listening");
  onTestFinished(() => {
    for (const end of ends) end.destroy();
    relay.close();
  });
  const address = relay.address();
  assert(typeof address === "object" && address !== null);
  return {
    origin: `http://127.0.0.1:${address.port}`,
    hold() {
      isHolding = true;
    },
    release() {
      isHolding = false;
      release.resolve();
    },
    heldConnectionCount: () => heldConnectionCount,
  };
}

async function startServiceBehindRelay(options: Parameters<typeof memoryCarrier>[0]) {
  let run: Awaited<ReturnType<typeof memoryCarrier>> | undefined;
  const server = await startServer(
    async (request) => {
      assert.exists(run);
      return run.service.fetch(request);
    },
    async (pathname) => {
      assert.exists(run);
      return run.service.channelServiceAt(pathname);
    },
  );
  const relay = await startRelayTo(server.origin);
  run = await memoryCarrier({ ...options, origin: relay.origin });
  return { relay, mailboxes: run.mailboxes };
}

describe("a mailbox that a carrier opened", () => {
  it("has what a sender's post sends there handed over to whoever holds its key, which its inbox receives", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, offer } = await withAccount(actor);
    const options = { transports: [http] };
    const tasks = new Tasks(queryable, Date.now);
    const inbox = await new Post(tasks, options).openInbox((publicKey) => offer.open(actor, publicKey));
    const sender = memoryQueryable();
    const noteSchema = schema("Note", { text: string() });
    const note = encodeObject(noteSchema, { text: "hello, Alice" });
    await sender.store.commit({
      roots: [inbox.mailbox, note.link],
      blobs: [...(await queryable.store.closure(inbox.mailbox)).blobs.values(), note, ...noteSchema.blobs],
    });
    const outbox = await new Post(new Tasks(sender, Date.now), options).outbox(inbox.mailbox);
    await outbox.send(note.link);
    const { opener } = await readMailboxKey(inbox.key, await tasks.reading());
    const receivedDeliveries: unknown[] = [];
    await takeCiphertextsAt(queryable, inbox.mailbox, {
      key: opener,
      take: async (ciphertext) => void receivedDeliveries.push(await inbox.receive(ciphertext)),
    });
    await expect
      .poll(() => receivedDeliveries)
      .toMatchObject([{ direction: "inbound", bundle: note.link, mailbox: inbox.mailbox }]);
    expect(await queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    const { transport } = (await readObject(queryable.store, inbox.mailbox, mailboxSchema)).data;
    const { url } = (await readObject(queryable.store, transport.link, http.schema)).data;
    await expect.poll(() => waitingAt(run.mailboxes, url)).toEqual([]);
  });

  it("is read from the store by the key that its request named, while a mailbox of another key at its transport object is not", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const options = { transports: [http] };
    const post = new Post(new Tasks(queryable, Date.now), options);
    const inbox = await post.openInbox((publicKey) => offer.open(actor, publicKey));
    const { transport } = (await readObject(queryable.store, inbox.mailbox, mailboxSchema)).data;
    const other = await post.openInbox(() => readObject(queryable.store, transport.link, http.schema));

    assert.exists(await serviceMailboxAt(inbox.mailbox, await readingOf(queryable)));
    expect(await serviceMailboxAt(other.mailbox, await readingOf(queryable))).toBeUndefined();
  });

  it("is not read from the store while the latest Service that the store holds is refused for an offer that it lists, as that Service is when found by its identifier", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, services, offer } = await withAccount(actor);
    const { mailbox } = await openMailbox(queryable, offer, actor);
    const service = await serviceActor(1_000);
    const otherRoot = keys.encode(mallory.key);
    await queryable.store.commit({ roots: [otherRoot.link], blobs: otherRoot.blobs });
    const otherOffer = encodeObject(accountOfferSchema, { identity: new LinkValue(otherRoot.link) });
    await receiveAtMailbox(queryable, decodeBundle(await signedService(run.origin, [otherOffer], service, 9_000)));
    const refusal = /lists an offer that names another identifier/;
    await expect(services.latestOf(service.signedIdentity)).rejects.toThrow(refusal);
    await expect(serviceMailboxAt(mailbox, await readingOf(queryable))).rejects.toThrow(refusal);
  });

  it("is taken from where the latest Service that the store holds says, once the carrier moved", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, services, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const movedService = await startCarrier({
      queryable: run.queryable,
      accounts: run.accounts,
      mailboxes: run.mailboxes,
      start: 5_000,
    });
    await services.fetch(movedService.origin);
    await run.close();
    const { taken } = await takeCiphertextsAt(queryable, mailbox);
    await expect.poll(() => taken).toEqual([new Uint8Array([1])]);
  });

  it("is opened again by the same request, and taken from, once the root of its carrier signed a later identity version and the carrier started again", async () => {
    let current: Carrier | undefined;
    const server = await startServer(
      async (request) => {
        assert.exists(current);
        return current.fetch(request);
      },
      async (pathname) => {
        assert.exists(current);
        return current.channelServiceAt(pathname);
      },
    );
    const run = await memoryCarrier({ origin: server.origin });
    current = run.service;
    const actor = await actorOf(alice);
    const { queryable, services } = client();
    const before = await services.fetch(server.origin);
    const offersBefore = firstOffersOf(before);
    await offersBefore.accountOffer.accept(actor);
    const { transport, mailbox } = await openMailbox(queryable, offersBefore.mailboxOffer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const later = await publish(serviceSigner, { prior: before.signedIdentity, at: 2_000 });
    await run.queryable.store.commit({ roots: [later.link], blobs: later.blobs });
    const { accounts, mailboxes } = run;
    current = (
      await memoryCarrier({ queryable: run.queryable, accounts, mailboxes, origin: server.origin, start: 3_000 })
    ).service;
    const offersAfter = firstOffersOf(await services.fetch(server.origin));
    expect((await offersAfter.accountOffer.accept(actor)).service.link).toBe(before.signedIdentity.link);
    expect((await openMailbox(queryable, offersAfter.mailboxOffer, actor)).transport.link).toBe(transport.link);
    const { taken } = await takeCiphertextsAt(queryable, mailbox);
    await expect.poll(() => taken).toEqual([new Uint8Array([1])]);
  });

  it("is taken from where the carrier is, however late a Service by a key taken out is", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const removedActor = await removeAgent(queryable);
    const lateServiceBundle = await signedService("https://elsewhere.example", [], removedActor, 9_000);
    await receiveAtMailbox(queryable, decodeBundle(lateServiceBundle));
    const { taken } = await takeCiphertextsAt(queryable, mailbox);
    await expect.poll(() => taken).toEqual([new Uint8Array([1])]);
  });

  it("has what waits handed over as the channel opens, and each ciphertext as it arrives after", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const { taken } = await takeCiphertextsAt(queryable, mailbox);
    await expect.poll(() => taken).toEqual([new Uint8Array([1])]);
    expect((await postTo(transport.data.url, new Uint8Array([2]))).status).toBe(204);
    await expect.poll(() => taken).toEqual([new Uint8Array([1]), new Uint8Array([2])]);
    await expect.poll(() => waitingAt(run.mailboxes, transport.data.url)).toEqual([]);
  });

  it("has a ciphertext that the receiver failed to take handed over again on a channel opened after, as the carrier ends the one it failed on", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const failed = await takeCiphertextsAt(queryable, mailbox, {
      take: async () => {
        throw new Error("the disk is full");
      },
    });
    await failed.isDone;
    expect(failed.taken).toEqual([new Uint8Array([1])]);
    expect(await waitingAt(run.mailboxes, transport.data.url)).toEqual([new Uint8Array([1])]);
    const { taken } = await takeCiphertextsAt(queryable, mailbox);
    await expect.poll(() => taken).toEqual([new Uint8Array([1])]);
    await expect.poll(() => waitingAt(run.mailboxes, transport.data.url)).toEqual([]);
  });

  it("keeps at the carrier what the receiver was taking as the signal aborted, and leaves nothing listening to the signal", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const taking = await takeCiphertextsAt(queryable, mailbox, { take: async () => taking.abort() });
    await taking.isDone;
    expect(taking.taken).toEqual([new Uint8Array([1])]);
    expect(getEventListeners(taking.signal, "abort")).toEqual([]);
    expect((await postTo(transport.data.url, new Uint8Array([2]))).status).toBe(204);
    expect(await waitingAt(run.mailboxes, transport.data.url)).toEqual([new Uint8Array([1]), new Uint8Array([2])]);
    expect(taking.taken).toEqual([new Uint8Array([1])]);
  });

  it("is taken from by none but whoever holds its key, and its carrier ends the channel of another", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const other = await takeCiphertextsAt(queryable, mailbox, { key: await MailboxKey.fromSecretKey(keyOf(8)) });
    await other.isDone;
    expect(other.taken).toEqual([]);
    expect(await waitingAt(run.mailboxes, transport.data.url)).toEqual([new Uint8Array([1])]);
  });

  it("is taken from no more once its carrier serves no channel, which takes nothing and throws nothing", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, offer } = await withAccount(actor);
    const { mailbox } = await openMailbox(queryable, offer, actor);
    await run.close();
    const taking = await takeCiphertextsAt(queryable, mailbox);
    await expect(taking.isDone).resolves.toBeUndefined();
    expect(taking.taken).toEqual([]);
    expect(getEventListeners(taking.signal, "abort")).toEqual([]);
  });

  it("is taken from though what its carrier sends is on its way for half a minute", async () => {
    const actor = await actorOf(alice);
    const { relay, mailboxes } = await startServiceBehindRelay({
      offeredTerms: { ...terms, quotaBytes: 1024 ** 2, messageLimitBytes: 64 * 1024 },
    });
    const { queryable, services } = client();
    const { accountOffer, mailboxOffer } = firstOffersOf(await services.fetch(relay.origin));
    await accountOffer.accept(actor);
    const { transport, mailbox } = await openMailbox(queryable, mailboxOffer, actor);
    const ciphertext = new Uint8Array(32 * 1024).fill(1);
    expect((await postTo(transport.data.url, ciphertext)).status).toBe(204);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    onTestFinished(() => void vi.useRealTimers());

    relay.hold();
    const { taken } = await takeCiphertextsAt(queryable, mailbox);
    await expect.poll(relay.heldConnectionCount).toBe(1);
    vi.advanceTimersByTime(30_000);
    relay.release();
    await expect.poll(() => taken).toEqual([ciphertext]);
    await expect.poll(() => waitingAt(mailboxes, transport.data.url)).toEqual([]);
  });

  it("is taken from where its carrier is, though an acknowledgement at its send id and key, of a request by a key taken out, came in at a mailbox", async () => {
    const earlier = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const later = await publish(wallet, { prior: earlier, agents: [phone.key], at: 2_000 });
    const actor = actorSigningBy(phone, later);
    const { queryable, offer } = await withAccount(actor);
    const before = await inboundRowsOf(queryable);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const [[acknowledgement] = []] = (await inboundRowsOf(queryable)).filter(
      ([link]) => !before.some(([held]) => held === link),
    );
    assert.exists(acknowledgement);
    const sendId = new URL(transport.data.url).pathname.slice(1);
    let other: Bundle;
    let at = 1;
    do {
      other = await mailboxAcknowledgementBy(
        await actorOf(mallory),
        actorSigningBy(laptop, earlier),
        mallory,
        sendId,
        at++,
      );
    } while (other.link >= acknowledgement);
    await receiveAtMailbox(queryable, other);
    const { taken } = await takeCiphertextsAt(queryable, mailbox);
    await expect.poll(() => taken).toEqual([new Uint8Array([1])]);
  });

  it("is none of a carrier's to pick up when the store has no record of opening it", async () => {
    const { origin } = await startCarrier();
    const { queryable, services } = client();
    await services.fetch(origin);
    const mailbox = await writeMailbox(queryable, `${origin}/${"0".repeat(32)}`);
    expect(await serviceMailboxAt(mailbox.link, await readingOf(queryable))).toBeUndefined();
  });
});

async function mailboxAcknowledgementBy(
  by: FixedActor,
  requester: FixedActor,
  offerer: Signer,
  sendId: string,
  at = 1,
) {
  const root = keys.encode(offerer.key);
  const mailboxOffer = encodeObject(mailboxOfferSchema, { identity: new LinkValue(root.link), ...terms });
  const request = encodeObject(mailboxRequestSchema, {
    offer: new LinkValue(mailboxOffer.link),
    key: mailboxKey.publicKey,
  });
  const requestSignature = await requester.sign(request);
  const acknowledgement = encodeObject(mailboxAcknowledgementSchema, {
    request: new LinkValue(requestSignature.link),
    at,
    sendId: hex.decode(sendId),
    pickupId: hex.decode("2".repeat(32)),
  });
  const signature = await by.sign(acknowledgement);
  const blobs = [
    acknowledgement,
    ...mailboxAcknowledgementSchema.blobs,
    ...requestSignature.blobs,
    request,
    ...mailboxRequestSchema.blobs,
    mailboxOffer,
    ...mailboxOfferSchema.blobs,
    ...root.blobs,
  ];
  return decodeBundle(encodeBundle(signature.link, [...signature.blobs, ...blobs]));
}

describe("a mailbox acknowledgement that came in at a mailbox", () => {
  const sendId = "1".repeat(32);

  async function clientHolding(acknowledgement: Bundle) {
    const { origin } = await startCarrier();
    const { queryable, services } = client();
    await services.fetch(origin);
    const mailbox = await writeMailbox(queryable, `${origin}/${sendId}`);
    await tasksAt(queryable).run(new ReceiveBundleTask(acknowledgement, mailbox));
    return { queryable, mailbox };
  }

  it.each<
    [
      string,
      (
        account: FixedActor,
        other: FixedActor,
      ) => Promise<readonly [by: FixedActor, requester: FixedActor, offerer: Signer]>,
    ]
  >([
    [
      "the carrier signed it of the account's request",
      async (account) => [await serviceActor(1_000), account, serviceSigner],
    ],
    ["someone else signed it of their own request, for their own offer", async (_, other) => [other, other, mallory]],
    ["someone else signed it of the account's request", async (account, other) => [other, account, serviceSigner]],
  ])("does not open the mailbox for the account to pick up, though %s", async (_, partiesOf) => {
    const account = await actorOf(alice);
    const [by, requester, offerer] = await partiesOf(account, await actorOf(mallory));
    const { queryable, mailbox } = await clientHolding(await mailboxAcknowledgementBy(by, requester, offerer, sendId));
    expect(await serviceMailboxAt(mailbox.link, await readingOf(queryable))).toBeUndefined();
  });
});
