import { getEventListeners, once } from "node:events";
import { type AddressInfo, connect, createServer } from "node:net";
import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import type { CollectionQueryable } from "@estoc/collection";
import { ed25519, type Signer } from "@estoc/identity";
import { type MailboxData, mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport as http } from "@estoc/mailbox/http";
import { type EncodedObject, encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { ReceiveBundleTask, Tasks } from "@estoc/task";
import { hex } from "@scure/base";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import { type ServicePickup, serviceMailboxAt } from "../../src/client/service-mailbox.ts";
import {
  accountOfferSchema,
  mailboxAcknowledgementSchema,
  mailboxOfferSchema,
  mailboxRequestSchema,
} from "../../src/index.ts";
import type { MailboxService } from "../../src/server.ts";
import {
  actorOf,
  actorSigningBy,
  type FixedActor,
  keys,
  memoryQueryable,
  memoryService,
  publish,
  readingOf,
  serviceActor,
  serviceSigner,
  signer,
  startServer,
  startService,
  tasksAt,
  terms,
} from "../fixtures.ts";
import {
  alice,
  bob,
  client,
  firstOffersOf,
  inboundRowsOf,
  keyOf,
  laptop,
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

async function pickupOf(queryable: CollectionQueryable, mailbox: Link<EncodedObject<MailboxData>>, actor: FixedActor) {
  const reading = () => new Tasks(queryable, Date.now).reading();
  const serviceMailbox = await serviceMailboxAt(mailbox, await reading());
  assert.exists(serviceMailbox);
  return serviceMailbox.pickup(actor, reading);
}

async function heldServiceMailbox(queryable: CollectionQueryable, mailbox: Link<EncodedObject<MailboxData>>) {
  const serviceMailbox = await serviceMailboxAt(mailbox, await readingOf(queryable));
  assert.exists(serviceMailbox);
  return serviceMailbox;
}

function closeOnceTestFinished() {
  const controller = new AbortController();
  onTestFinished(() => controller.abort());
  return controller.signal;
}

async function pickUpAll(pickup: ServicePickup, signal?: AbortSignal) {
  const ciphertexts: Uint8Array[] = [];
  for await (const arrival of pickup.arrivals(signal)) {
    ciphertexts.push(arrival.ciphertext);
    await arrival.drop();
  }
  return ciphertexts;
}

const UNHELD_BYTE_COUNT = 1024;

/**
 * why: stands for a network that is slow: once it holds, what the service sends on a connection past the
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
      for await (const data of far as AsyncIterable<Buffer>) {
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
  return {
    origin: `http://127.0.0.1:${(relay.address() as AddressInfo).port}`,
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

async function startServiceBehindRelay(options: Parameters<typeof memoryService>[0]) {
  let run: Awaited<ReturnType<typeof memoryService>> | undefined;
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
  run = await memoryService({ ...options, origin: relay.origin });
  return relay;
}

describe("a mailbox that a service opened", () => {
  it("receives what a sender's post sends there, which its inbox keeps once it is picked up", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const options = { transports: [http] };
    const post = new Post(new Tasks(queryable, Date.now), options);
    const inbox = await post.openInbox((publicKey) => offer.open(actor, publicKey));
    const sender = memoryQueryable();
    const noteSchema = schema("Note", { text: string() });
    const note = encodeObject(noteSchema, { text: "hello, Alice" });
    await sender.store.commit({
      roots: [inbox.mailbox, note.link],
      blobs: [...(await queryable.store.closure(inbox.mailbox)).values(), note.bytes, ...noteSchema.blobs],
    });
    const senderPost = new Post(new Tasks(sender, Date.now), options);
    const outbox = await senderPost.outbox(inbox.mailbox);
    await outbox.send(note.link);
    const [ciphertext, ...more] = await pickUpAll(await pickupOf(queryable, inbox.mailbox, actor));
    expect(more).toEqual([]);
    assert.exists(ciphertext);
    expect(await inbox.receive(ciphertext)).toMatchObject({
      direction: "inbound",
      bundle: note.link,
      mailbox: inbox.mailbox,
    });
    expect(await queryable.store.get(note.link)).toEqual(note.bytes);
    expect(await pickUpAll(await pickupOf(queryable, inbox.mailbox, actor))).toEqual([]);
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

  it("is picked up by any agent that the root of its account lists", async () => {
    const signedIdentity = await publish(wallet, { agents: [laptop.key, phone.key] });
    const opener = actorSigningBy(laptop, signedIdentity);
    const { queryable, offer } = await withAccount(opener);
    const { transport, mailbox } = await openMailbox(queryable, offer, opener);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    expect(await pickUpAll(await pickupOf(queryable, mailbox, actorSigningBy(phone, signedIdentity)))).toEqual([
      new Uint8Array([1]),
    ]);
  });

  it("is read from the store with the Signed Identity that opened it, though the store holds a later identity version", async () => {
    const earlier = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const { queryable, offer } = await withAccount(actorSigningBy(laptop, earlier));
    const { mailbox } = await openMailbox(queryable, offer, actorSigningBy(laptop, earlier));
    const later = await publish(wallet, { prior: earlier, agents: [phone.key], at: 2_000 });
    await queryable.store.commit({ roots: [later.link], blobs: later.blobs });
    expect((await serviceMailboxAt(mailbox, await readingOf(queryable)))?.opener.link).toBe(earlier.link);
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

  it("is picked up where the latest Service that the store holds says, once the service moved", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, services, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const movedService = await startService({
      queryable: run.queryable,
      accounts: run.accounts,
      mailboxes: run.mailboxes,
      start: 5_000,
    });
    await services.fetch(movedService.origin);
    await run.close();
    expect(await pickUpAll(await pickupOf(queryable, mailbox, actor))).toEqual([new Uint8Array([1])]);
  });

  it("is opened again by the same request, and picked up, once the root of its service signed a later identity version and the service started again", async () => {
    let current: MailboxService | undefined;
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
    const run = await memoryService({ origin: server.origin });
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
      await memoryService({ queryable: run.queryable, accounts, mailboxes, origin: server.origin, start: 3_000 })
    ).service;
    const offersAfter = firstOffersOf(await services.fetch(server.origin));
    expect((await offersAfter.accountOffer.accept(actor)).service.link).toBe(before.signedIdentity.link);
    expect((await openMailbox(queryable, offersAfter.mailboxOffer, actor)).transport.link).toBe(transport.link);
    expect(await pickUpAll(await pickupOf(queryable, mailbox, actor))).toEqual([new Uint8Array([1])]);
  });

  it("is picked up where the service is, however late a Service by a key taken out is", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const removedActor = await removeAgent(queryable);
    const lateServiceBundle = await signedService("https://elsewhere.example", [], removedActor, 9_000);
    await receiveAtMailbox(queryable, decodeBundle(lateServiceBundle));
    expect(await pickUpAll(await pickupOf(queryable, mailbox, actor))).toEqual([new Uint8Array([1])]);
  });

  // why: under the root of 120 agents, each of the 101 drops is signed with that identity and verified by
  // the service, and a loaded machine takes longer over them than the time limit a test has by default.
  const BATCHES_TIME_LIMIT_MS = 30_000;

  it.each<[string, () => Promise<FixedActor>]>([
    ["by an identity", () => actorOf(alice)],
    [
      "by an agent of a root that lists so many that a request for a mailbox comes near 64 KiB",
      async () => {
        const [agent, ...more] = Array.from({ length: 120 }, (_, n) => signer(ed25519, 16 + n));
        assert.exists(agent);
        return actorSigningBy(agent, await publish(wallet, { agents: [agent, ...more].map(({ key }) => key) }));
      },
    ],
  ])(
    "is picked up a batch at a time %s, each request done with the batch before",
    async (_, actorFor) => {
      const actor = await actorFor();
      const { run, queryable, offer } = await withAccount(actor);
      const { transport, mailbox } = await openMailbox(queryable, offer, actor);
      const send = new URL(transport.data.url).pathname;
      const ciphertexts = Array.from({ length: 101 }, (_, n) => new Uint8Array([n]));
      for (const ciphertext of ciphertexts) {
        const request = new Request(new URL(send, run.origin), { method: "POST", body: ciphertext });
        expect((await run.service.fetch(request)).status).toBe(204);
      }
      expect(await pickUpAll(await pickupOf(queryable, mailbox, actor))).toEqual(ciphertexts);
      expect(await pickUpAll(await pickupOf(queryable, mailbox, actor))).toEqual([]);
    },
    BATCHES_TIME_LIMIT_MS,
  );

  it("hands out again, in the same pickup, what the receiver did not drop", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    for (const fill of [1, 2]) expect((await postTo(transport.data.url, new Uint8Array([fill]))).status).toBe(204);
    const fills: (number | undefined)[] = [];
    for await (const arrival of (await pickupOf(queryable, mailbox, actor)).arrivals()) {
      fills.push(arrival.ciphertext[0]);
      if (fills.length === 2) await arrival.drop();
      if (fills.length === 4) break;
    }
    expect(fills).toEqual([1, 2, 1, 1]);
  });

  it("no longer holds what a receiver dropped, though the pickup ends with that drop", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    for await (const arrival of (await pickupOf(queryable, mailbox, actor)).arrivals()) {
      await arrival.drop();
      break;
    }
    expect(await pickUpAll(await pickupOf(queryable, mailbox, actor))).toEqual([]);
  });

  it("keeps what a receiver drops after its signal aborted, and has that drop throw", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const controller = new AbortController();
    for await (const arrival of (await pickupOf(queryable, mailbox, actor)).arrivals(controller.signal)) {
      controller.abort();
      await expect(arrival.drop()).rejects.toThrow("the channel is closed");
    }
    expect(await pickUpAll(await pickupOf(queryable, mailbox, actor))).toEqual([new Uint8Array([1])]);
  });

  it("is not picked up while its service serves no channel, which throws that the channel closed", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, offer } = await withAccount(actor);
    const { mailbox } = await openMailbox(queryable, offer, actor);
    await run.close();
    await expect(pickUpAll(await pickupOf(queryable, mailbox, actor))).rejects.toThrow(
      "the channel closed before the reply",
    );
  });

  it("is picked up until the signal aborts", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    for (const fill of [1, 2]) expect((await postTo(transport.data.url, new Uint8Array([fill]))).status).toBe(204);
    const controller = new AbortController();
    const ciphertexts: Uint8Array[] = [];
    for await (const arrival of (await pickupOf(queryable, mailbox, actor)).arrivals(controller.signal)) {
      ciphertexts.push(arrival.ciphertext);
      controller.abort();
    }
    expect(ciphertexts).toEqual([new Uint8Array([1])]);
  });

  it("is picked up though what its service sends is on its way for long", async () => {
    const actor = await actorOf(alice);
    const relay = await startServiceBehindRelay({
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
    const pickedUp = pickUpAll(await pickupOf(queryable, mailbox, actor));
    await expect.poll(relay.heldConnectionCount).toBe(1);
    vi.advanceTimersByTime(60_000);
    relay.release();
    expect(await pickedUp).toEqual([ciphertext]);
  });

  it("whose service refuses a pickup throws what the service said", async () => {
    const earlier = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const { queryable, offer } = await withAccount(actorSigningBy(laptop, earlier));
    const { mailbox } = await openMailbox(queryable, offer, actorSigningBy(laptop, earlier));
    const later = await publish(wallet, { prior: earlier, agents: [laptop.key], at: 2_000 });
    await openMailbox(queryable, offer, actorSigningBy(laptop, later), keyOf(8));
    await expect(pickUpAll(await pickupOf(queryable, mailbox, actorSigningBy(phone, earlier)))).rejects.toThrow(
      /is not honored/,
    );
  });

  it("is picked up by an agent that the root lists, once a later identity version takes out the key that opened it", async () => {
    const earlier = await publish(wallet, { agents: [laptop.key, phone.key], at: 1_000 });
    const { queryable, offer } = await withAccount(actorSigningBy(laptop, earlier));
    const { transport, mailbox } = await openMailbox(queryable, offer, actorSigningBy(laptop, earlier));
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    const later = await publish(wallet, { prior: earlier, agents: [phone.key], at: 2_000 });
    await openMailbox(queryable, offer, actorSigningBy(phone, later), keyOf(8));
    expect(await pickUpAll(await pickupOf(queryable, mailbox, actorSigningBy(phone, later)))).toEqual([
      new Uint8Array([1]),
    ]);
  });

  it("is picked up where its service is, though an acknowledgement at its send id and key, of a request by a key taken out, came in at a mailbox", async () => {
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
    expect(await pickUpAll(await pickupOf(queryable, mailbox, actor))).toEqual([new Uint8Array([1])]);
  });

  it("is not picked up for another identifier than the one whose request opened it", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const { mailbox } = await openMailbox(queryable, offer, actor);
    await expect(pickUpAll(await pickupOf(queryable, mailbox, await actorOf(bob)))).rejects.toThrow(
      /the request is signed for another identifier/,
    );
  });

  it("is none of a service's to pick up when the store has no record of opening it", async () => {
    const { origin } = await startService();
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
  const request = encodeObject(mailboxRequestSchema, { offer: new LinkValue(mailboxOffer.link), key: keyOf(7) });
  const requestSignature = await requester.sign(request);
  const acknowledgement = encodeObject(mailboxAcknowledgementSchema, {
    request: new LinkValue(requestSignature.link),
    at,
    sendId: hex.decode(sendId),
    pickupId: hex.decode("2".repeat(32)),
  });
  const signature = await by.sign(acknowledgement);
  const blobs = [
    acknowledgement.bytes,
    ...mailboxAcknowledgementSchema.blobs,
    ...requestSignature.blobs,
    request.bytes,
    ...mailboxRequestSchema.blobs,
    mailboxOffer.bytes,
    ...mailboxOfferSchema.blobs,
    ...root.blobs,
  ];
  return decodeBundle(encodeBundle(signature.link, [...signature.blobs, ...blobs]));
}

describe("the calls of the arrivals at a mailbox that a service opened", () => {
  it("are answered by the receiver as the channel opens, and again as a ciphertext arrives", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    const receiver = vi.fn(async () => {});

    void (await heldServiceMailbox(queryable, mailbox)).answerArrivalCalls(receiver, closeOnceTestFinished());
    await expect.poll(() => receiver.mock.calls.length).toBe(1);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    await expect.poll(() => receiver.mock.calls.length).toBe(2);
  });

  it("are replied to once the receiver is done, so the service calls once more for what arrived meanwhile", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    const firstAnswer = Promise.withResolvers<void>();
    let answerCount = 0;
    const receiver = async () => {
      answerCount += 1;
      if (answerCount === 1) await firstAnswer.promise;
    };

    void (await heldServiceMailbox(queryable, mailbox)).answerArrivalCalls(receiver, closeOnceTestFinished());
    await expect.poll(() => answerCount).toBe(1);
    for (const fill of [1, 2]) expect((await postTo(transport.data.url, new Uint8Array([fill]))).status).toBe(204);
    expect(answerCount).toBe(1);
    firstAnswer.resolve();
    await expect.poll(() => answerCount).toBe(2);
    expect((await postTo(transport.data.url, new Uint8Array([3]))).status).toBe(204);
    await expect.poll(() => answerCount).toBe(3);
  });

  it("are answered no more once the receiver threw, which is thrown once the channel closed", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    let answerCount = 0;
    const receiver = async () => {
      answerCount += 1;
      throw new Error("the disk is full");
    };

    const serviceMailbox = await heldServiceMailbox(queryable, mailbox);
    await expect(serviceMailbox.answerArrivalCalls(receiver, closeOnceTestFinished())).rejects.toThrow(
      "the disk is full",
    );
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    expect(await pickUpAll(await pickupOf(queryable, mailbox, actor))).toEqual([new Uint8Array([1])]);
    expect(answerCount).toBe(1);
  });

  it("are answered until the signal aborts, which leaves nothing listening to it", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const { transport, mailbox } = await openMailbox(queryable, offer, actor);
    const controller = new AbortController();
    const receiver = vi.fn(async () => {});

    const arrivalCalls = (await heldServiceMailbox(queryable, mailbox)).answerArrivalCalls(receiver, controller.signal);
    await expect.poll(() => receiver.mock.calls.length).toBe(1);
    controller.abort();
    await arrivalCalls;
    expect(getEventListeners(controller.signal, "abort")).toEqual([]);
    expect((await postTo(transport.data.url, new Uint8Array([1]))).status).toBe(204);
    expect(await pickUpAll(await pickupOf(queryable, mailbox, actor))).toEqual([new Uint8Array([1])]);
    expect(receiver.mock.calls.length).toBe(1);
  });

  it("are none while its service serves no channel, which has the receiver answer nothing and throws nothing", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, offer } = await withAccount(actor);
    const { mailbox } = await openMailbox(queryable, offer, actor);
    await run.close();
    const receiver = vi.fn(async () => {});

    const signal = closeOnceTestFinished();
    await (await heldServiceMailbox(queryable, mailbox)).answerArrivalCalls(receiver, signal);
    expect(receiver.mock.calls.length).toBe(0);
    expect(getEventListeners(signal, "abort")).toEqual([]);
  });
});

describe("a mailbox acknowledgement that came in at a mailbox", () => {
  const sendId = "1".repeat(32);

  async function clientHolding(acknowledgement: Bundle) {
    const { origin } = await startService();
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
      "the service signed it of the account's request",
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
