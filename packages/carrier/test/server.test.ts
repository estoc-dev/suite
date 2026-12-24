import { decodeBundle } from "@estoc/bundle";
import { answerCalls, answerTo, portChannel } from "@estoc/channel";
import { MailboxKey } from "@estoc/mailbox";
import { Closure, DataObject } from "@estoc/object";
import { hex } from "@scure/base";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { mailboxOfferSchema } from "../src/index.ts";
import { type Mailboxes, MemoryMailboxes } from "../src/mailboxes.ts";
import { proveMailboxKeyCall, takeCiphertextCall } from "../src/pickup-calls.ts";
import type { Carrier } from "../src/server.ts";
import { SqliteMailboxes } from "../src/sqlite.ts";
import { makeTemporaryPath, memoryCarrier, offerAt, terms } from "./fixtures.ts";

const request = (path: string, init?: RequestInit) => new Request(new URL(path, "https://mail.example"), init);

const getRoot = (carrier: Carrier) => carrier.fetch(request("/"));
const post = (carrier: Carrier, id: string, body: Uint8Array<ArrayBuffer>) =>
  carrier.fetch(request(`/${id}`, { method: "POST", body }));
async function fetchOffer(carrier: Carrier) {
  const { root, blobs } = decodeBundle(new Uint8Array(await (await getRoot(carrier)).arrayBuffer()));
  return new DataObject(new Closure(root, blobs).root, mailboxOfferSchema);
}

const keyOf = (fill: number) => new Uint8Array(32).fill(fill);
const mailboxKey = await MailboxKey.fromSecretKey(keyOf(0x11));
const otherMailboxKey = await MailboxKey.fromSecretKey(keyOf(0x22));
const defaultOrigin = "https://mail.example";
const ciphertextOf = (fill: number, length = 64) => new Uint8Array(length).fill(fill);

const postKey = async (carrier: Carrier, key: Uint8Array) =>
  post(carrier, (await fetchOffer(carrier)).link, new Uint8Array(key));

async function openMailbox(carrier: Carrier, key = mailboxKey.publicKey): Promise<string> {
  expect((await postKey(carrier, key)).status).toBe(204);
  return hex.encode(key);
}

describe("a carrier", () => {
  it("answers GET / with its offer of mailboxes, which names its origin and its terms", async () => {
    const { carrier } = memoryCarrier();
    const response = await getRoot(carrier);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect((await fetchOffer(carrier)).data).toEqual({ origin: "https://mail.example", ...terms });
  });

  it("answers 404 at a link that is no offer of its, and at any other path", async () => {
    const { carrier } = memoryCarrier();
    const offer = await fetchOffer(carrier);
    for (const path of [
      `/sha256:${"0".repeat(64)}`,
      `/${offerAt("https://post.example").link}`,
      `/${offer.link.toUpperCase()}`,
      `/${offer.link}/`,
      "/offer",
      "/mailboxes",
    ])
      expect((await carrier.fetch(request(path, { method: "POST", body: "x" }))).status).toBe(404);
  });

  it("answers 405 to another method, saying which it takes", async () => {
    const { carrier } = memoryCarrier();
    const put = await carrier.fetch(request("/", { method: "PUT", body: "x" }));
    expect(put.status).toBe(405);
    expect(put.headers.get("allow")).toBe("GET");
    const get = await carrier.fetch(request(`/${(await fetchOffer(carrier)).link}`));
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
  });

  it("answers a browser's preflight from another origin alike at each path, whether or not something is there", async () => {
    const { carrier } = memoryCarrier();
    const offer = await fetchOffer(carrier);
    const mailbox = await openMailbox(carrier);
    const unopened = hex.encode(otherMailboxKey.publicKey);
    for (const name of ["", offer.link, mailbox, unopened, `sha256:${"0".repeat(64)}`, "offer"]) {
      const response = await carrier.fetch(request(`/${name}`, { method: "OPTIONS" }));
      expect(response.status).toBe(204);
      expect(Object.fromEntries(response.headers)).toMatchObject({
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST",
        "access-control-allow-headers": "content-type",
      });
    }
  });

  it.each([
    ["a url that is not an origin", "https://mail.example/inbox", /is not an origin/],
    ["an origin that its client reaches no carrier at", "wss://mail.example", /reached over https/],
  ])("is refused %s", (_, origin, reason) => {
    expect(() => memoryCarrier({ origin })).toThrow(reason);
  });
});

describe("a carrier started again", () => {
  it("on the same SQLite file keeps the mailboxes it opened, and what waits at them", async () => {
    const path = await makeTemporaryPath();
    const before = new SqliteMailboxes(path);
    const { carrier } = memoryCarrier({ mailboxes: before });
    const mailbox = await openMailbox(carrier);
    expect((await post(carrier, mailbox, ciphertextOf(1))).status).toBe(204);
    before.close();
    const after = new SqliteMailboxes(path);
    onTestFinished(() => after.close());
    const { carrier: again } = memoryCarrier({ mailboxes: after });
    expect((await post(again, mailbox, ciphertextOf(2))).status).toBe(204);
    const pickup = await pickupAt(again, mailbox);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1), ciphertextOf(2)]);
  });
});

async function waitingAt(mailboxes: Mailboxes, mailbox: string) {
  return (await mailboxes.waitingCiphertexts(mailbox, 0)).map(({ ciphertext }) => ciphertext);
}

/** why: each ciphertext is replied to once the test releases it, so what waits for a reply is told apart. */
function heldReplies() {
  const releases: (() => void)[] = [];
  return {
    take: () => new Promise<void>((release) => releases.push(release)),
    release: () => releases.shift()?.(),
  };
}

/** why: the carrier's end is closed once it is served, as the server of its channels does. */
async function pickupAt(
  carrier: Carrier,
  mailbox: string,
  {
    nonceOf = (challenge) => mailboxKey.openChallenge(challenge, defaultOrigin),
    take = async () => {},
  }: {
    readonly nonceOf?: (challenge: Uint8Array) => Promise<Uint8Array>;
    readonly take?: (ciphertext: Uint8Array) => Promise<void>;
  } = {},
) {
  const serve = await carrier.channelServiceAt(`/${mailbox}`);
  assert.exists(serve);
  const { port1, port2 } = new MessageChannel();
  const [receivingEnd, carrierEnd] = [portChannel(port1), portChannel(port2)];
  onTestFinished(() => receivingEnd.close());
  const taken: Uint8Array[] = [];
  void answerCalls(receivingEnd, [
    answerTo(proveMailboxKeyCall, async ({ data: { challenge } }) => ({ nonce: await nonceOf(challenge) })),
    answerTo(takeCiphertextCall, async ({ data: { ciphertext } }) => {
      taken.push(ciphertext);
      await take(ciphertext);
      return {};
    }),
  ]);
  return {
    taken,
    isDoneServing: serve(carrierEnd).finally(() => carrierEnd.close()),
    close: () => receivingEnd.close(),
  };
}

describe("a carrier's offer of mailboxes", () => {
  it("opens a mailbox for the public key that is posted to it, and answers 204", async () => {
    const { carrier, mailboxes } = memoryCarrier();
    const response = await postKey(carrier, mailboxKey.publicKey);
    expect(response.status).toBe(204);
    expect(await mailboxes.mailboxWithKey(hex.encode(mailboxKey.publicKey))).toMatchObject({ terms });
  });

  it("answers 204 to a key posted again, and keeps the mailbox of it with what waits there", async () => {
    const { carrier, mailboxes } = memoryCarrier();
    const mailbox = await openMailbox(carrier);
    expect((await post(carrier, mailbox, ciphertextOf(1))).status).toBe(204);
    expect(await openMailbox(carrier)).toBe(mailbox);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(1)]);
  });

  it.each<[string, () => Promise<Uint8Array>]>([
    ["no bytes", async () => new Uint8Array()],
    ["31 bytes", async () => mailboxKey.publicKey.subarray(1)],
    ["33 bytes", async () => new Uint8Array(33)],
    [
      "the SPKI encoding of a key by Web Crypto",
      async () =>
        new Uint8Array(
          await crypto.subtle.exportKey(
            "spki",
            await crypto.subtle.importKey("raw", new Uint8Array(mailboxKey.publicKey), "X25519", true, []),
          ),
        ),
    ],
  ])("answers 400 to %s in place of the 32 bytes of a key, and opens no mailbox", async (_, body) => {
    const { carrier, mailboxes } = memoryCarrier();
    const key = await body();
    const response = await postKey(carrier, key);
    expect(response.status).toBe(400);
    expect(await response.text()).toMatch(/X25519 public key of 32 bytes/);
    expect(await mailboxes.mailboxWithKey(hex.encode(key))).toBeUndefined();
  });

  it("is all that opens a mailbox once the carrier offers other terms, as its former offer answers 404", async () => {
    const { carrier, mailboxes } = memoryCarrier();
    const formerOffer = await fetchOffer(carrier);
    const { carrier: again } = memoryCarrier({ mailboxes, offeredTerms: { ...terms, messageLimitBytes: 100 } });
    expect((await post(again, formerOffer.link, new Uint8Array(mailboxKey.publicKey))).status).toBe(404);
    expect(await mailboxes.mailboxWithKey(hex.encode(mailboxKey.publicKey))).toBeUndefined();
  });

  it("keeps a mailbox on the terms that it was first opened on once the carrier offers other terms, though its key is posted to the new offer", async () => {
    const { carrier, mailboxes } = memoryCarrier();
    const mailbox = await openMailbox(carrier);
    const { carrier: again } = memoryCarrier({ mailboxes, offeredTerms: { ...terms, messageLimitBytes: 100 } });
    expect(await openMailbox(again)).toBe(mailbox);
    expect((await post(again, mailbox, ciphertextOf(1, 1_000))).status).toBe(204);
  });
});

describe("a mailbox that a carrier opened", () => {
  async function carrierWithMailbox(options: Parameters<typeof memoryCarrier>[0] = {}) {
    const run = memoryCarrier(options);
    return { ...run, mailbox: await openMailbox(run.carrier) };
  }

  it("keeps a ciphertext posted to it, answering 204, and hands what waits over one at a time, the earliest first, dropping each at the reply to it", async () => {
    const { carrier, mailboxes, mailbox } = await carrierWithMailbox();
    const [first, second] = [ciphertextOf(1), ciphertextOf(2)];
    for (const ciphertext of [first, second]) expect((await post(carrier, mailbox, ciphertext)).status).toBe(204);
    const replies = heldReplies();
    const pickup = await pickupAt(carrier, mailbox, replies);
    await expect.poll(() => pickup.taken).toEqual([first]);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([first, second]);
    replies.release();
    await expect.poll(() => pickup.taken).toEqual([first, second]);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([second]);
    replies.release();
    await expect.poll(() => waitingAt(mailboxes, mailbox)).toEqual([]);
  });

  it("keeps a ciphertext that arrives twice once, and takes it again when what waits is at its quota", async () => {
    const { carrier, mailboxes, mailbox } = await carrierWithMailbox();
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const ciphertext of [...ciphertextsFillingQuota, ...ciphertextsFillingQuota])
      expect((await post(carrier, mailbox, ciphertext)).status).toBe(204);
    expect(await waitingAt(mailboxes, mailbox)).toEqual(ciphertextsFillingQuota);
  });

  it("answers 413 to a ciphertext over the size its offer names, and keeps nothing of it", async () => {
    const { carrier, mailboxes, mailbox } = await carrierWithMailbox();
    expect((await post(carrier, mailbox, ciphertextOf(1, terms.messageLimitBytes))).status).toBe(204);
    expect((await post(carrier, mailbox, ciphertextOf(2, terms.messageLimitBytes + 1))).status).toBe(413);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(1, terms.messageLimitBytes)]);
  });

  it("answers 429 once what waits would come to more than its quota, and takes ciphertexts again once some were replied to", async () => {
    const { carrier, mailbox } = await carrierWithMailbox();
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const ciphertext of ciphertextsFillingQuota)
      expect((await post(carrier, mailbox, ciphertext)).status).toBe(204);
    const over = await post(carrier, mailbox, ciphertextOf(5));
    expect(over.status).toBe(429);
    expect(await over.text()).toMatch(/holds at most 4096 bytes/);
    const replies = heldReplies();
    const pickup = await pickupAt(carrier, mailbox, replies);
    await expect.poll(() => pickup.taken).toHaveLength(1);
    expect((await post(carrier, mailbox, ciphertextOf(5))).status).toBe(429);
    replies.release();
    await expect.poll(() => pickup.taken).toHaveLength(2);
    expect((await post(carrier, mailbox, ciphertextOf(5))).status).toBe(204);
  });

  it("lets what waited longer than the retention its offer names wait no more, and hands it over on no channel", async () => {
    const clock = { now: 1_000 };
    const { carrier, mailbox } = await carrierWithMailbox({ clock });
    expect((await post(carrier, mailbox, ciphertextOf(1))).status).toBe(204);
    clock.now += 1;
    expect((await post(carrier, mailbox, ciphertextOf(2))).status).toBe(204);
    clock.now += terms.retentionMilliseconds;
    const pickup = await pickupAt(carrier, mailbox);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(2)]);
  });

  it.each<[string, () => Promise<Mailboxes>]>([
    ["a MemoryMailboxes", async () => new MemoryMailboxes()],
    [
      "a SqliteMailboxes",
      async () => {
        const mailboxes = new SqliteMailboxes(await makeTemporaryPath());
        onTestFinished(() => mailboxes.close());
        return mailboxes;
      },
    ],
  ])(
    "hands over at a reply what waits by then, and not what stopped waiting while the reply was awaited, kept by %s",
    async (_, open) => {
      const clock = { now: 1_000 };
      const { carrier, mailbox } = await carrierWithMailbox({ clock, mailboxes: await open() });
      const [first, expired, later] = [ciphertextOf(1), ciphertextOf(2), ciphertextOf(3)];
      expect((await post(carrier, mailbox, first)).status).toBe(204);
      clock.now += 1;
      expect((await post(carrier, mailbox, expired)).status).toBe(204);
      clock.now += terms.retentionMilliseconds - 1;
      const replies = heldReplies();
      const pickup = await pickupAt(carrier, mailbox, replies);
      await expect.poll(() => pickup.taken).toEqual([first]);
      clock.now += 2;
      expect((await post(carrier, mailbox, later)).status).toBe(204);
      replies.release();
      await expect.poll(() => pickup.taken).toEqual([first, later]);
    },
  );

  it("does not count what waited longer than the retention its offer names toward its quota", async () => {
    const clock = { now: 1_000 };
    const { carrier, mailboxes, mailbox } = await carrierWithMailbox({ clock });
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const ciphertext of ciphertextsFillingQuota)
      expect((await post(carrier, mailbox, ciphertext)).status).toBe(204);
    clock.now += terms.retentionMilliseconds;
    expect((await post(carrier, mailbox, ciphertextOf(5))).status).toBe(429);
    clock.now += 1;
    expect((await post(carrier, mailbox, ciphertextOf(5))).status).toBe(204);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(5)]);
  });

  it.each<[string, (challenge: Uint8Array) => Promise<Uint8Array>]>([
    ["with bytes that are not the nonce", async () => new Uint8Array(32)],
    ["by opening it with another key", (challenge) => otherMailboxKey.openChallenge(challenge, defaultOrigin)],
    ["by opening it at another origin", (challenge) => mailboxKey.openChallenge(challenge, "https://other.example")],
  ])("hands nothing over on a channel that answers the challenge %s, and ends it", async (_, nonceOf) => {
    const { carrier, mailboxes, mailbox } = await carrierWithMailbox();
    expect((await post(carrier, mailbox, ciphertextOf(1))).status).toBe(204);
    const pickup = await pickupAt(carrier, mailbox, { nonceOf });
    await pickup.isDoneServing;
    expect(pickup.taken).toEqual([]);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(1)]);
  });

  it("hands over on a channel what waits as it opens, and each ciphertext that arrives after", async () => {
    const { carrier, mailbox } = await carrierWithMailbox();
    expect((await post(carrier, mailbox, ciphertextOf(1))).status).toBe(204);
    const pickup = await pickupAt(carrier, mailbox);
    for (const fill of [2, 3]) {
      await expect.poll(() => pickup.taken).toHaveLength(fill - 1);
      expect((await post(carrier, mailbox, ciphertextOf(fill))).status).toBe(204);
    }
    await expect.poll(() => pickup.taken).toEqual([1, 2, 3].map((fill) => ciphertextOf(fill)));
  });

  it("hands a ciphertext over once though it arrives again while its call waits for the reply", async () => {
    const { carrier, mailbox } = await carrierWithMailbox();
    const replies = heldReplies();
    const pickup = await pickupAt(carrier, mailbox, replies);
    expect((await post(carrier, mailbox, ciphertextOf(1))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    expect((await post(carrier, mailbox, ciphertextOf(1))).status).toBe(204);
    replies.release();
    expect((await post(carrier, mailbox, ciphertextOf(2))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1), ciphertextOf(2)]);
  });

  it("hands a ciphertext over on each channel open at its mailbox while none has replied to it, and on none at another", async () => {
    const { carrier, mailbox } = await carrierWithMailbox();
    const other = await openMailbox(carrier, otherMailboxKey.publicKey);
    const [first, second] = [
      await pickupAt(carrier, mailbox, heldReplies()),
      await pickupAt(carrier, mailbox, heldReplies()),
    ];
    const atOther = await pickupAt(carrier, other, {
      nonceOf: (challenge) => otherMailboxKey.openChallenge(challenge, defaultOrigin),
    });
    expect((await post(carrier, mailbox, ciphertextOf(1))).status).toBe(204);
    for (const pickup of [first, second]) await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    expect((await post(carrier, other, ciphertextOf(2))).status).toBe(204);
    await expect.poll(() => atOther.taken).toEqual([ciphertextOf(2)]);
  });

  it("hands a channel nothing more while a call on it waits for its reply, and takes ciphertexts meanwhile", async () => {
    const { carrier, mailbox } = await carrierWithMailbox();
    const replies = heldReplies();
    const pickup = await pickupAt(carrier, mailbox, replies);
    expect((await post(carrier, mailbox, ciphertextOf(1))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    for (const fill of [2, 3]) expect((await post(carrier, mailbox, ciphertextOf(fill))).status).toBe(204);
    expect(pickup.taken).toEqual([ciphertextOf(1)]);
    replies.release();
    await expect.poll(() => pickup.taken).toHaveLength(2);
    replies.release();
    await expect.poll(() => pickup.taken).toEqual([1, 2, 3].map((fill) => ciphertextOf(fill)));
  });

  it.each<[string, (pickup: Awaited<ReturnType<typeof pickupAt>>) => void, () => Promise<void>]>([
    [
      "its receiver refused it",
      () => {},
      async () => {
        throw new Error("the disk is full");
      },
    ],
    ["the channel closed before the reply", (pickup) => pickup.close(), () => new Promise(() => {})],
  ])(
    "keeps a ciphertext once %s, ends serving that channel, and hands the ciphertext over on one opened after",
    async (_, end, take) => {
      const { carrier, mailboxes, mailbox } = await carrierWithMailbox();
      expect((await post(carrier, mailbox, ciphertextOf(1))).status).toBe(204);
      const ended = await pickupAt(carrier, mailbox, { take });
      await expect.poll(() => ended.taken).toEqual([ciphertextOf(1)]);
      end(ended);
      await ended.isDoneServing;
      expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(1)]);
      const next = await pickupAt(carrier, mailbox);
      await expect.poll(() => waitingAt(mailboxes, mailbox)).toEqual([]);
      expect(next.taken).toEqual([ciphertextOf(1)]);
    },
  );

  it("serves a channel until it closes, as the challenge waits for its answer", async () => {
    const { carrier, mailbox } = await carrierWithMailbox();
    const pickup = await pickupAt(carrier, mailbox, { nonceOf: () => new Promise(() => {}) });
    pickup.close();
    await expect(pickup.isDoneServing).resolves.toBeUndefined();
  });

  it("serves a channel until it closes, as it waits for a ciphertext to arrive", async () => {
    const { carrier, mailbox } = await carrierWithMailbox();
    const pickup = await pickupAt(carrier, mailbox);
    expect((await post(carrier, mailbox, ciphertextOf(1))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    pickup.close();
    await expect(pickup.isDoneServing).resolves.toBeUndefined();
  });

  it("serves no channel at a key that no mailbox is opened for, nor at another path", async () => {
    const { carrier, mailbox } = await carrierWithMailbox();
    for (const name of [hex.encode(otherMailboxKey.publicKey), mailbox.toUpperCase(), `${mailbox}/`, ""])
      expect(await carrier.channelServiceAt(`/${name}`)).toBeUndefined();
  });

  it("answers 404, which a page of another origin may read, to a ciphertext for a key that no mailbox is opened for", async () => {
    const { carrier } = await carrierWithMailbox();
    const response = await post(carrier, hex.encode(otherMailboxKey.publicKey), ciphertextOf(1));
    expect(response.status).toBe(404);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });
});
