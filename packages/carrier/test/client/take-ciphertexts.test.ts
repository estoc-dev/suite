import { getEventListeners, once } from "node:events";
import { connect, createServer } from "node:net";
import { MailboxKey, mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { Closure, DataObject, encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { ActionHost, type InboundObject } from "@estoc/task";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import { StoredPost } from "../../../mailbox/test/stored-post.ts";
import { readCollectionRootsOf } from "../../../task/test/hosts.ts";
import { takeCiphertexts } from "../../src/client/take-ciphertexts.ts";
import type { Mailboxes } from "../../src/mailboxes.ts";
import { memoryCarrier, memoryQueryable, startCarrier, startServer, terms } from "../fixtures.ts";
import { fetchOfferAt } from "./fixtures.ts";

const keyOf = (fill: number) => new Uint8Array(32).fill(fill);
const mailboxKey = await MailboxKey.fromSecretKey(keyOf(7));

const postTo = (url: string, ciphertext: Uint8Array<ArrayBuffer>) => fetch(url, { method: "POST", body: ciphertext });

const openMailboxAt = async (origin: string): Promise<string> =>
  (await (await fetchOfferAt(origin)).open(mailboxKey.publicKey)).data.url;

async function carrierWithMailbox() {
  const run = await startCarrier();
  return { run, url: await openMailboxAt(run.origin) };
}

/** why: the signal aborts once the test finished, so no channel that a test leaves open outlives it. */
function takeCiphertextsAt(
  url: string,
  {
    key = mailboxKey,
    take = async () => {},
  }: { key?: MailboxKey; take?: (ciphertext: Uint8Array) => Promise<void> } = {},
) {
  const controller = new AbortController();
  onTestFinished(() => controller.abort());
  const taken: Uint8Array[] = [];
  const isDone = takeCiphertexts(
    new URL(url),
    key,
    async (ciphertext) => {
      taken.push(ciphertext);
      await take(ciphertext);
    },
    controller.signal,
  );
  return { taken, isDone, signal: controller.signal, abort: () => controller.abort() };
}

async function waitingAt(mailboxes: Mailboxes, url: string) {
  return (await mailboxes.waitingCiphertexts(new URL(url).pathname.slice(1), 0)).map(({ ciphertext }) => ciphertext);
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

async function startCarrierBehindRelay(options: Parameters<typeof memoryCarrier>[0]) {
  let run: ReturnType<typeof memoryCarrier> | undefined;
  const server = await startServer(
    async (request) => {
      assert.exists(run);
      return run.carrier.fetch(request);
    },
    async (pathname) => {
      assert.exists(run);
      return run.carrier.channelServiceAt(pathname);
    },
  );
  const relay = await startRelayTo(server.origin);
  run = memoryCarrier({ ...options, origin: relay.origin });
  return { relay, mailboxes: run.mailboxes };
}

describe("a mailbox that a carrier opened", () => {
  it("has what a sender's post sends there handed over to whoever holds its key, which its inbox receives", async () => {
    const run = await startCarrier();
    const queryable = memoryQueryable();
    const offer = await fetchOfferAt(run.origin);
    const options = { transports: [httpTransport] };
    const key = await MailboxKey.generate();
    const transport = await offer.open(key.publicKey);
    const { url } = transport.data;
    const inbox = await new StoredPost(new ActionHost(queryable, Date.now), options).openInbox(key, transport);
    const note = encodeObject(schema("Note", { text: string() }), { text: "hello, Alice" });
    const snapshot = await queryable.store.readHead();
    const { root: mailbox } = await Closure.readFrom(await snapshot.readObject(inbox.mailbox));
    const outbox = await new Post(options).outbox(new DataObject(mailbox, mailboxSchema));
    await outbox.send(note, Date.now);
    const receivedInbounds: (InboundObject | undefined)[] = [];
    takeCiphertextsAt(url, {
      key,
      take: async (ciphertext) => void receivedInbounds.push(await inbox.receive(ciphertext)),
    });
    await expect.poll(() => receivedInbounds).toHaveLength(1);
    const [inbound] = receivedInbounds;
    assert.exists(inbound);
    expect(inbound.data.via?.link).toBe(inbox.mailbox);
    expect(await readCollectionRootsOf(inbound)).toEqual([note.link]);
    expect(await queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    await expect.poll(() => waitingAt(run.mailboxes, url)).toEqual([]);
  });

  it("has what waits handed over as the channel opens, and each ciphertext as it arrives after", async () => {
    const { run, url } = await carrierWithMailbox();
    expect((await postTo(url, new Uint8Array([1]))).status).toBe(204);
    const { taken } = takeCiphertextsAt(url);
    await expect.poll(() => taken).toEqual([new Uint8Array([1])]);
    expect((await postTo(url, new Uint8Array([2]))).status).toBe(204);
    await expect.poll(() => taken).toEqual([new Uint8Array([1]), new Uint8Array([2])]);
    await expect.poll(() => waitingAt(run.mailboxes, url)).toEqual([]);
  });

  it("has a ciphertext that the receiver failed to take handed over again on a channel opened after, as the carrier ends the one it failed on", async () => {
    const { run, url } = await carrierWithMailbox();
    expect((await postTo(url, new Uint8Array([1]))).status).toBe(204);
    const failed = takeCiphertextsAt(url, {
      take: async () => {
        throw new Error("the disk is full");
      },
    });
    await failed.isDone;
    expect(failed.taken).toEqual([new Uint8Array([1])]);
    expect(await waitingAt(run.mailboxes, url)).toEqual([new Uint8Array([1])]);
    const { taken } = takeCiphertextsAt(url);
    await expect.poll(() => taken).toEqual([new Uint8Array([1])]);
    await expect.poll(() => waitingAt(run.mailboxes, url)).toEqual([]);
  });

  it("keeps at the carrier what the receiver was taking as the signal aborted, and leaves nothing listening to the signal", async () => {
    const { run, url } = await carrierWithMailbox();
    expect((await postTo(url, new Uint8Array([1]))).status).toBe(204);
    const taking = takeCiphertextsAt(url, { take: async () => taking.abort() });
    await taking.isDone;
    expect(taking.taken).toEqual([new Uint8Array([1])]);
    expect(getEventListeners(taking.signal, "abort")).toEqual([]);
    expect((await postTo(url, new Uint8Array([2]))).status).toBe(204);
    expect(await waitingAt(run.mailboxes, url)).toEqual([new Uint8Array([1]), new Uint8Array([2])]);
    expect(taking.taken).toEqual([new Uint8Array([1])]);
  });

  it("is taken from by none but whoever holds its key, and its carrier ends the channel of another", async () => {
    const { run, url } = await carrierWithMailbox();
    expect((await postTo(url, new Uint8Array([1]))).status).toBe(204);
    const other = takeCiphertextsAt(url, { key: await MailboxKey.fromSecretKey(keyOf(8)) });
    await other.isDone;
    expect(other.taken).toEqual([]);
    expect(await waitingAt(run.mailboxes, url)).toEqual([new Uint8Array([1])]);
  });

  it("is taken from no more once its carrier serves no channel, which takes nothing and throws nothing", async () => {
    const { run, url } = await carrierWithMailbox();
    await run.close();
    const taking = takeCiphertextsAt(url);
    await expect(taking.isDone).resolves.toBeUndefined();
    expect(taking.taken).toEqual([]);
    expect(getEventListeners(taking.signal, "abort")).toEqual([]);
  });

  it("is taken from though what its carrier sends is on its way for half a minute", async () => {
    const { relay, mailboxes } = await startCarrierBehindRelay({
      offeredTerms: { ...terms, quotaBytes: 1024 ** 2, messageLimitBytes: 64 * 1024 },
    });
    const url = await openMailboxAt(relay.origin);
    const ciphertext = new Uint8Array(32 * 1024).fill(1);
    expect((await postTo(url, ciphertext)).status).toBe(204);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    onTestFinished(() => void vi.useRealTimers());

    relay.hold();
    const { taken } = takeCiphertextsAt(url);
    await expect.poll(relay.heldConnectionCount).toBe(1);
    vi.advanceTimersByTime(30_000);
    relay.release();
    await expect.poll(() => taken).toEqual([ciphertext]);
    await expect.poll(() => waitingAt(mailboxes, url)).toEqual([]);
  });
});
