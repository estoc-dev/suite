import { decodeBundle } from "@estoc/bundle";
import { answerCalls, answerTo, portChannel } from "@estoc/channel";
import { ed25519 } from "@estoc/identity";
import { decodeMailboxPublicKey, MailboxKey } from "@estoc/mailbox";
import { encodeObject, type Link, LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { peopleFunctions, peopleIn } from "@estoc/people";
import { FunctionTable, type Queryable, QueryableSnapshot } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { earliestArrivals, recordedWrittenObjects, Tasks } from "@estoc/task";
import { hex } from "@scure/base";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  locations,
  type MailboxTerms,
  mailboxOfferSchema,
  recordedIdentityVersions,
  serviceSchema,
} from "../src/index.ts";
import { type Mailboxes, MemoryMailboxes } from "../src/mailboxes.ts";
import { proveMailboxKeyCall, takeCiphertextCall } from "../src/pickup-calls.ts";
import { type Carrier, type CarrierOptions, loadCarrier } from "../src/server.ts";
import { SignCurrentServiceTask } from "../src/sign-current-service-task.ts";
import { SqliteMailboxes } from "../src/sqlite.ts";
import {
  actorSigningBy,
  dataOf,
  makeTemporaryPath,
  memoryCarrier,
  memoryQueryable,
  publish,
  readingOf,
  recordIdentityVersion,
  recordSecretKey,
  secretKey,
  serviceActor,
  serviceIdentity,
  serviceRoot,
  serviceSigner,
  setUpService,
  signatures,
  signedAtOrigins,
  signer,
  taskHolder,
  terms,
  writtenObjectsIn,
} from "./fixtures.ts";

const request = (path: string, init?: RequestInit) => new Request(new URL(path, "https://mail.example"), init);

const getRoot = (service: Carrier) => service.fetch(request("/"));
const post = (service: Carrier, id: string, body: Uint8Array<ArrayBuffer>) =>
  service.fetch(request(`/${id}`, { method: "POST", body }));
const bundleOf = async (response: Response) => decodeBundle(new Uint8Array(await response.arrayBuffer()));
const recordedObjectsOf = async (queryable: Queryable) => (await writtenObjectsIn(queryable)).sort();
async function recordedSignaturesOf(queryable: Queryable) {
  const links: Link<unknown>[] = [];
  for (const link of await recordedObjectsOf(queryable))
    if ((await readObjectNaming(queryable.store, link, signatures.schema)) !== undefined) links.push(link);
  return links;
}
async function rootOf(service: Carrier) {
  const bundle = await bundleOf(await getRoot(service));
  const signature = await signatures.read(bundle.link, bundle);
  const { data } = await readObject(bundle, signature.object, serviceSchema);
  const [listed] = data.offers;
  assert.exists(listed);
  return { signature, data, offer: await readObject(bundle, listed.link, mailboxOfferSchema) };
}

const keyOf = (fill: number) => new Uint8Array(32).fill(fill);
const mailboxKey = await MailboxKey.fromSecretKey(keyOf(0x11));
const otherMailboxKey = await MailboxKey.fromSecretKey(keyOf(0x22));
const defaultOrigin = "https://mail.example";
const ciphertextOf = (fill: number, length = 64) => new Uint8Array(length).fill(fill);

const postKey = async (service: Carrier, key: Uint8Array) =>
  post(service, (await rootOf(service)).offer.link, new Uint8Array(key));

async function openMailbox(service: Carrier, key = mailboxKey.publicKey): Promise<string> {
  expect((await postKey(service, key)).status).toBe(204);
  return hex.encode(key);
}

describe("a carrier", () => {
  it("answers GET / with its signature over a Service at its origin, which lists its offer of mailboxes", async () => {
    const { service } = await memoryCarrier({ start: 3_000 });
    const response = await getRoot(service);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    const { signature, data, offer } = await rootOf(service);
    expect(signature.signedIdentity.identity.link).toBe(serviceIdentity(3_000).link);
    expect(data).toEqual({
      origin: "https://mail.example",
      at: 3_000,
      offers: [new LinkValue(offer.link)],
    });
    expect(offer.data).toEqual({ identity: new LinkValue(serviceRoot.link), ...terms });
  });

  it("opens a mailbox when the options it is loaded with inherit their fields", async () => {
    const queryable = memoryQueryable();
    await setUpService({ queryable });
    const options: CarrierOptions = {
      origin: "https://mail.example",
      tasks: new Tasks(queryable, () => 2_000),
      mailboxes: new MemoryMailboxes(),
      terms,
    };
    const service = await loadCarrier(Object.create(options));
    expect((await postKey(service, mailboxKey.publicKey)).status).toBe(204);
  });

  it("offers mailboxes on the terms it is loaded with, where they inherit some of their fields", async () => {
    const queryable = memoryQueryable();
    await setUpService({ queryable });
    const inheritedTerms: MailboxTerms = Object.assign(
      Object.create({ retentionMilliseconds: 60_000, quotaBytes: 4096 }),
      {
        messageLimitBytes: 512,
      },
    );
    const service = await loadCarrier({
      origin: "https://mail.example",
      tasks: new Tasks(queryable, () => 2_000),
      mailboxes: new MemoryMailboxes(),
      terms: inheritedTerms,
    });
    expect((await rootOf(service)).offer.data).toEqual({
      identity: new LinkValue(serviceRoot.link),
      retentionMilliseconds: 60_000,
      quotaBytes: 4096,
      messageLimitBytes: 512,
    });
  });

  it("answers 404 at a link that is no offer of its, and at any other path", async () => {
    const { service } = await memoryCarrier();
    const { offer } = await rootOf(service);
    for (const path of [
      `/sha256:${"0".repeat(64)}`,
      `/${offer.link.toUpperCase()}`,
      `/${offer.link}/`,
      "/offer",
      "/mailboxes",
    ])
      expect((await service.fetch(request(path, { method: "POST", body: "x" }))).status).toBe(404);
  });

  it("answers 405 to another method, saying which it takes", async () => {
    const { service } = await memoryCarrier();
    const put = await service.fetch(request("/", { method: "PUT", body: "x" }));
    expect(put.status).toBe(405);
    expect(put.headers.get("allow")).toBe("GET");
    const get = await service.fetch(request(`/${(await rootOf(service)).offer.link}`));
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
  });

  it("answers a browser's preflight for posting a public key from another origin", async () => {
    const { service } = await memoryCarrier();
    const response = await service.fetch(request(`/${(await rootOf(service)).offer.link}`, { method: "OPTIONS" }));
    expect(response.status).toBe(204);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "content-type",
    });
  });

  it("answers 410 at the id of an offer that only an earlier Service of its lists", async () => {
    const { service, queryable } = await memoryCarrier({ start: 3_000 });
    const droppedSchema = schema("Dropped offer", { identity: link() });
    const droppedOffer = encodeObject(droppedSchema, { identity: new LinkValue(serviceRoot.link) });
    const asService = await serviceActor(3_000);
    const earlier = encodeObject(serviceSchema, {
      origin: "https://mail.example",
      at: 2_000,
      offers: [new LinkValue(droppedOffer.link)],
    });
    const signature = await asService.sign(earlier);
    const blobs = [...signature.blobs, earlier, droppedOffer, ...droppedSchema.blobs];
    await queryable.store.commit({ roots: [signature.link], blobs });
    expect((await post(service, droppedOffer.link, keyOf(1))).status).toBe(410);
  });

  it("answers with the latest Service that its store holds, which a start elsewhere may have signed since", async () => {
    const { service, queryable } = await memoryCarrier();
    await memoryCarrier({ queryable, origin: "https://post.example", start: 9_000 });
    expect((await rootOf(service)).data).toMatchObject({ origin: "https://post.example", at: 9_000 });
    expect((await postKey(service, mailboxKey.publicKey)).status).toBe(204);
  });

  it("answers with the Service whose signature has the greater link, of two at the same at, whichever its store took first", async () => {
    const [first, second] = [await memoryCarrier(), await memoryCarrier()];
    const { data } = await rootOf(first.service);
    const origins = ["https://one.example", "https://two.example"];
    const [greater, lesser] = await signedAtOrigins({ ...data, at: 9_000 }, origins);
    assert.exists(greater);
    assert.exists(lesser);
    for (const { object, signature } of [greater, lesser])
      await first.queryable.store.commit({ roots: [signature.link], blobs: [...signature.blobs, object] });
    for (const { object, signature } of [lesser, greater])
      await second.queryable.store.commit({ roots: [signature.link], blobs: [...signature.blobs, object] });
    for (const { service } of [first, second])
      expect((await rootOf(service)).signature.link).toBe(greater.signature.link);
  });

  it("answers alike from two starts at once on one store, at two origins, though both sign the same at", async () => {
    const holder = taskHolder(SignCurrentServiceTask, "outcome");
    const queryable = memoryQueryable();
    await setUpService({ queryable, start: 10_000 });
    holder.isHolding = true;
    const starting = ["https://one.example", "https://two.example"].map((origin) =>
      memoryCarrier({ queryable, holder, origin, start: 10_000 }),
    );
    await vi.waitFor(() => expect(holder.pending).toHaveLength(2));
    holder.release();
    holder.release();
    const starts = await Promise.all(starting);
    const serviceSignatures = await Promise.all(
      (await recordedSignaturesOf(queryable)).map((link) => signatures.read(link, queryable.store)),
    );
    const ats = await Promise.all(
      serviceSignatures.map(async ({ object }) => (await readObject(queryable.store, object, serviceSchema)).data.at),
    );
    expect(ats).toEqual([10_000, 10_000]);
    const [one, two] = await Promise.all(starts.map(({ service }) => rootOf(service)));
    expect(one?.signature.link).toBe(two?.signature.link);
  });

  it("refuses to start at a url that is not an origin", async () => {
    await expect(memoryCarrier({ origin: "https://mail.example/inbox" })).rejects.toThrow(/is not an origin/);
  });

  it("refuses to start at an origin that its client reaches no carrier at, and signs no Service that names it", async () => {
    const queryable = memoryQueryable();
    await memoryCarrier({ queryable });
    const signed = await recordedSignaturesOf(queryable);
    await expect(memoryCarrier({ queryable, origin: "wss://mail.example", start: 5_000 })).rejects.toThrow(
      /reached over https/,
    );
    expect(await recordedSignaturesOf(queryable)).toEqual(signed);
  });
});

describe("the store of a carrier", () => {
  async function setUpStartedCarrier() {
    const queryable = memoryQueryable();
    const signedIdentity = await setUpService({ queryable });
    const { signature, data } = await rootOf((await memoryCarrier({ queryable })).service);
    return {
      signedIdentity,
      service: new LinkValue(signature.link),
      at: data.at,
      snapshot: new QueryableSnapshot(queryable, await queryable.store.snapshot()),
    };
  }
  const identifier = new LinkValue(serviceRoot.link);

  it("has a location of the Service that the carrier signed", async () => {
    const { snapshot, service, at } = await setUpStartedCarrier();
    expect(await dataOf(snapshot, locations)).toEqual([{ identifier, at, service }]);
  });

  it("has the identity version that the carrier was set up with", async () => {
    const { snapshot, signedIdentity } = await setUpStartedCarrier();
    expect(await dataOf(snapshot, recordedIdentityVersions)).toEqual([
      { identifier, signedIdentity: new LinkValue(signedIdentity.link) },
    ]);
  });

  it("has the signature of the carrier over its Service as written at the at of the Service", async () => {
    const { snapshot, service, at } = await setUpStartedCarrier();
    const rows = await dataOf(snapshot, recordedWrittenObjects.rowsWhere("object", service));
    expect(rows.map((data) => data.at)).toEqual([at]);
  });
});

describe("a carrier started on a store that records one identity version of its root", () => {
  it("signs as it, so a signature by an agent it lists is still honored", async () => {
    const queryable = memoryQueryable();
    const agent = signer(ed25519, 21);
    const listing = await publish(serviceSigner, { agents: [agent.key], at: 500 });
    await recordIdentityVersion(queryable, listing, 500);
    await recordSecretKey(queryable.store);
    const { service } = await memoryCarrier({ queryable });
    const { signature, offer } = await rootOf(service);
    expect(signature.signedIdentity.link).toBe(listing.link);
    const people = peopleIn(await readingOf(queryable));
    expect(await people.honors(await actorSigningBy(agent, listing).sign(offer))).toBe(true);
  });

  it("refuses to start when its store records the Secret Key of an agent that it lists and not of its root", async () => {
    const queryable = memoryQueryable();
    const agent = secretKey(ed25519, 21);
    const listing = await publish(serviceSigner, { agents: [agent.signer.key], at: 500 });
    await recordIdentityVersion(queryable, listing, 500);
    await recordSecretKey(queryable.store, agent);
    await expect(memoryCarrier({ queryable })).rejects.toThrow(
      `the store records no Secret Key of ${serviceRoot.link}`,
    );
  });
});

describe("a carrier started again", () => {
  it("answers with the same Service when its origin and its offer are as they were", async () => {
    const { service, queryable } = await memoryCarrier();
    const first = new Uint8Array(await (await getRoot(service)).arrayBuffer());
    const { service: again } = await memoryCarrier({ queryable, start: 9_000 });
    expect(new Uint8Array(await (await getRoot(again)).arrayBuffer())).toEqual(first);
    expect(await recordedSignaturesOf(queryable)).toHaveLength(1);
  });

  it("at another origin signs a new Service, which lists the offer that the one before lists", async () => {
    const { service, queryable } = await memoryCarrier();
    const before = await rootOf(service);
    const { service: moved } = await memoryCarrier({ queryable, origin: "https://post.example", start: 9_000 });
    const after = await rootOf(moved);
    expect(after.data).toEqual({ ...before.data, origin: "https://post.example", at: 9_000 });
    expect(await recordedSignaturesOf(queryable)).toEqual([before.signature.link, after.signature.link].sort());
    expect((await postKey(moved, mailboxKey.publicKey)).status).toBe(204);
  });

  it("signs as the current identity version of its root, and writes nothing but its signature over the new Service", async () => {
    const { service, queryable } = await memoryCarrier();
    const before = await rootOf(service);
    const recordsBefore = await recordedObjectsOf(queryable);
    const { service: moved } = await memoryCarrier({ queryable, origin: "https://post.example", start: 9_000 });
    const after = await rootOf(moved);
    expect(after.data.origin).toBe("https://post.example");
    expect(after.signature.signedIdentity.link).toBe(before.signature.signedIdentity.link);
    expect(await recordedObjectsOf(queryable)).toEqual([...recordsBefore, after.signature.link].sort());
  });

  it("signs a new Service as the identity version its store held when it began to start, and as a later one that the store takes in while it starts only when it next signs one", async () => {
    const first = await publish(serviceSigner, { at: 100 });
    const later = await publish(serviceSigner, { prior: first, at: 200 });
    const queryable = memoryQueryable();
    await recordIdentityVersion(queryable, first, 100);
    await recordSecretKey(queryable.store);
    await memoryCarrier({ queryable, start: 1_000 });
    const writtenBefore = new Set(await writtenObjectsIn(queryable));

    const holder = taskHolder(SignCurrentServiceTask, "reading");
    holder.isHolding = true;
    const starting = memoryCarrier({ queryable, holder, origin: "https://post.example", start: 2_000 });
    await vi.waitFor(() => expect(holder.pending).toHaveLength(1));
    await queryable.store.commit({ roots: [later.link], blobs: later.blobs });
    holder.release();
    await starting;

    const writtenAtStart = (await writtenObjectsIn(queryable)).filter((link) => !writtenBefore.has(link));
    expect(writtenAtStart).toHaveLength(1);
    const [signedAtStart] = writtenAtStart;
    assert.exists(signedAtStart);
    const signature = await signatures.read(signedAtStart, queryable.store);
    expect(signature.signedIdentity.link).toBe(first.link);
    expect((await readObject(queryable.store, signature.object, serviceSchema)).data).toMatchObject({
      origin: "https://post.example",
      at: 2_000,
    });
    const arrivals = earliestArrivals.rowsWhere("object", new LinkValue(later.link));
    expect(await dataOf(new QueryableSnapshot(queryable, await queryable.store.snapshot()), arrivals)).toEqual([]);

    const startedAgain = await memoryCarrier({ queryable, origin: "https://parcel.example", start: 3_000 });
    expect((await rootOf(startedAgain.service)).signature.signedIdentity.link).toBe(later.link);
  });

  it("once its root signed a later identity version, answers with the Service it signed before, and keeps the mailboxes it opened", async () => {
    const { service, queryable, mailboxes } = await memoryCarrier();
    const mailbox = await openMailbox(service);
    const before = await rootOf(service);
    const later = await publish(serviceSigner, { prior: before.signature.signedIdentity, at: 2_000 });
    await queryable.store.commit({ roots: [later.link], blobs: later.blobs });
    const { service: again } = await memoryCarrier({ queryable, mailboxes, start: 3_000 });
    const after = await rootOf(again);
    expect(after.signature.link).toBe(before.signature.link);
    const people = peopleIn(await readingOf(queryable));
    expect(await people.honors(after.signature)).toBe(true);
    await openMailbox(again, otherMailboxKey.publicKey);
    expect((await post(again, mailbox, ciphertextOf(1))).status).toBe(204);
    const pickup = await pickupAt(again, mailbox);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
  });

  it("at another origin with its clock behind signs a Service earlier than the one before, which stays the latest", async () => {
    const { service, queryable } = await memoryCarrier({ start: 5_000 });
    const before = await rootOf(service);
    const { service: movedService } = await memoryCarrier({ queryable, origin: "https://post.example", start: 1_000 });
    expect((await rootOf(movedService)).data).toEqual(before.data);
    const serviceSignatures = await Promise.all(
      (await recordedSignaturesOf(queryable)).map((link) => signatures.read(link, queryable.store)),
    );
    const services = await Promise.all(
      serviceSignatures.map(async ({ object }) => (await readObject(queryable.store, object, serviceSchema)).data),
    );
    expect(services).toContainEqual({ ...before.data, origin: "https://post.example", at: 1_000 });
  });

  it("on the same SQLite file keeps the mailboxes it opened, and what waits at them", async () => {
    const path = await makeTemporaryPath();
    const before = sqliteParts(path);
    const { service } = await memoryCarrier(before);
    const mailbox = await openMailbox(service);
    expect((await post(service, mailbox, ciphertextOf(1))).status).toBe(204);
    before.close();
    const after = sqliteParts(path);
    onTestFinished(after.close);
    const { service: again } = await memoryCarrier({ ...after, start: 9_000 });
    expect((await post(again, mailbox, ciphertextOf(2))).status).toBe(204);
    const pickup = await pickupAt(again, mailbox);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1), ciphertextOf(2)]);
  });
});

function sqliteParts(path: string) {
  const backend = new BlobsBackend(nodeDatabase(path));
  const mailboxes = new SqliteMailboxes(path);
  const close = () => {
    backend.close();
    mailboxes.close();
  };
  return {
    queryable: new TableQueryable(new Store(backend), new FunctionTable(peopleFunctions)),
    mailboxes,
    close,
  };
}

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
  service: Carrier,
  mailbox: string,
  {
    nonceOf = (challenge) => mailboxKey.openChallenge(challenge, defaultOrigin),
    take = async () => {},
  }: {
    readonly nonceOf?: (challenge: Uint8Array) => Promise<Uint8Array>;
    readonly take?: (ciphertext: Uint8Array) => Promise<void>;
  } = {},
) {
  const serve = await service.channelServiceAt(`/${mailbox}`);
  assert.exists(serve);
  const { port1, port2 } = new MessageChannel();
  const [receivingEnd, carrierEnd] = [portChannel(port1), portChannel(port2)];
  onTestFinished(() => receivingEnd.close());
  const taken: Uint8Array[] = [];
  void answerCalls(receivingEnd, [
    answerTo(proveMailboxKeyCall, async ({ challenge }) => ({ nonce: await nonceOf(challenge) })),
    answerTo(takeCiphertextCall, async ({ ciphertext }) => {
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
    const { service, mailboxes } = await memoryCarrier();
    const response = await postKey(service, mailboxKey.publicKey);
    expect(response.status).toBe(204);
    expect(await mailboxes.mailboxWithKey(hex.encode(mailboxKey.publicKey))).toMatchObject({ terms });
  });

  it("answers 204 to a key posted again, and keeps the mailbox of it with what waits there", async () => {
    const { service, mailboxes } = await memoryCarrier();
    const mailbox = await openMailbox(service);
    expect((await post(service, mailbox, ciphertextOf(1))).status).toBe(204);
    expect(await openMailbox(service)).toBe(mailbox);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(1)]);
  });

  it.each<[string, () => Promise<Uint8Array>]>([
    ["no bytes", async () => new Uint8Array()],
    ["31 bytes", async () => mailboxKey.publicKey.subarray(1)],
    ["33 bytes", async () => new Uint8Array(33)],
    [
      "the SPKI encoding of a key by Web Crypto",
      async () =>
        new Uint8Array(await crypto.subtle.exportKey("spki", await decodeMailboxPublicKey(mailboxKey.publicKey))),
    ],
  ])("answers 400 to %s in place of the 32 bytes of a key, and opens no mailbox", async (_, body) => {
    const { service, mailboxes } = await memoryCarrier();
    const key = await body();
    const response = await postKey(service, key);
    expect(response.status).toBe(400);
    expect(await response.text()).toMatch(/X25519 public key of 32 bytes/);
    expect(await mailboxes.mailboxWithKey(hex.encode(key))).toBeUndefined();
  });

  it("keeps a mailbox on the terms that it was first opened on once the carrier offers other terms, though its key is posted to the new offer", async () => {
    const { service, queryable, mailboxes } = await memoryCarrier();
    const { offer: formerOffer } = await rootOf(service);
    const mailbox = await openMailbox(service);
    const offeredTerms = { ...terms, messageLimitBytes: 100 };
    const { service: again } = await memoryCarrier({ queryable, mailboxes, offeredTerms, start: 9_000 });
    expect((await rootOf(again)).offer.data.messageLimitBytes).toBe(100);
    expect((await post(again, formerOffer.link, keyOf(1))).status).toBe(410);
    expect(await openMailbox(again)).toBe(mailbox);
    expect((await post(again, mailbox, ciphertextOf(1, 1_000))).status).toBe(204);
  });

  it("opens a mailbox on the terms of the offer that the latest Service lists, though another start on its store signed it", async () => {
    const { service, ...shared } = await memoryCarrier();
    const { service: newer } = await memoryCarrier({
      ...shared,
      offeredTerms: { ...terms, messageLimitBytes: 100 },
      start: 9_000,
    });
    expect((await rootOf(service)).offer.data.messageLimitBytes).toBe(100);
    const mailbox = await openMailbox(service);
    expect((await post(newer, mailbox, ciphertextOf(1, 101))).status).toBe(413);
    expect((await post(service, mailbox, ciphertextOf(1, 100))).status).toBe(204);
  });

  it("started again with its clock behind opens mailboxes by the offer that the latest Service lists, and answers 410 at its own", async () => {
    const { service, ...shared } = await memoryCarrier({ start: 5_000 });
    const { offer } = await rootOf(service);
    const offeredTerms = { ...terms, messageLimitBytes: 100 };
    const { service: behind } = await memoryCarrier({ ...shared, offeredTerms, start: 1_000 });
    expect((await rootOf(behind)).offer.link).toBe(offer.link);
    const mailbox = await openMailbox(behind);
    expect((await post(behind, mailbox, ciphertextOf(1, 1_000))).status).toBe(204);
    const own = encodeObject(mailboxOfferSchema, { identity: new LinkValue(serviceRoot.link), ...offeredTerms });
    expect((await post(behind, own.link, keyOf(1))).status).toBe(410);
  });
});

describe("a mailbox that a carrier opened", () => {
  async function serviceWithMailbox(options: Parameters<typeof memoryCarrier>[0] = {}) {
    const run = await memoryCarrier(options);
    return { ...run, mailbox: await openMailbox(run.service) };
  }

  it("keeps a ciphertext posted to it, answering 204, and hands what waits over one at a time, the earliest first, dropping each at the reply to it", async () => {
    const { service, mailboxes, mailbox } = await serviceWithMailbox();
    const [first, second] = [ciphertextOf(1), ciphertextOf(2)];
    for (const ciphertext of [first, second]) expect((await post(service, mailbox, ciphertext)).status).toBe(204);
    const replies = heldReplies();
    const pickup = await pickupAt(service, mailbox, replies);
    await expect.poll(() => pickup.taken).toEqual([first]);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([first, second]);
    replies.release();
    await expect.poll(() => pickup.taken).toEqual([first, second]);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([second]);
    replies.release();
    await expect.poll(() => waitingAt(mailboxes, mailbox)).toEqual([]);
  });

  it("keeps a ciphertext that arrives twice once, and takes it again when what waits is at its quota", async () => {
    const { service, mailboxes, mailbox } = await serviceWithMailbox();
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const ciphertext of [...ciphertextsFillingQuota, ...ciphertextsFillingQuota])
      expect((await post(service, mailbox, ciphertext)).status).toBe(204);
    expect(await waitingAt(mailboxes, mailbox)).toEqual(ciphertextsFillingQuota);
  });

  it("answers 413 to a ciphertext over the size its offer names, and keeps nothing of it", async () => {
    const { service, mailboxes, mailbox } = await serviceWithMailbox();
    expect((await post(service, mailbox, ciphertextOf(1, terms.messageLimitBytes))).status).toBe(204);
    expect((await post(service, mailbox, ciphertextOf(2, terms.messageLimitBytes + 1))).status).toBe(413);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(1, terms.messageLimitBytes)]);
  });

  it("answers 429 once what waits would come to more than its quota, and takes ciphertexts again once some were replied to", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const ciphertext of ciphertextsFillingQuota)
      expect((await post(service, mailbox, ciphertext)).status).toBe(204);
    const over = await post(service, mailbox, ciphertextOf(5));
    expect(over.status).toBe(429);
    expect(await over.text()).toMatch(/holds at most 4096 bytes/);
    const replies = heldReplies();
    const pickup = await pickupAt(service, mailbox, replies);
    await expect.poll(() => pickup.taken).toHaveLength(1);
    expect((await post(service, mailbox, ciphertextOf(5))).status).toBe(429);
    replies.release();
    await expect.poll(() => pickup.taken).toHaveLength(2);
    expect((await post(service, mailbox, ciphertextOf(5))).status).toBe(204);
  });

  it("lets what waited longer than the retention its offer names wait no more, and hands it over on no channel", async () => {
    const clock = { now: 1_000 };
    const { service, mailbox } = await serviceWithMailbox({ clock });
    expect((await post(service, mailbox, ciphertextOf(1))).status).toBe(204);
    clock.now += 1;
    expect((await post(service, mailbox, ciphertextOf(2))).status).toBe(204);
    clock.now += terms.retentionMilliseconds;
    const pickup = await pickupAt(service, mailbox);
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
      const { service, mailbox } = await serviceWithMailbox({ clock, mailboxes: await open() });
      const [first, expired, later] = [ciphertextOf(1), ciphertextOf(2), ciphertextOf(3)];
      expect((await post(service, mailbox, first)).status).toBe(204);
      clock.now += 1;
      expect((await post(service, mailbox, expired)).status).toBe(204);
      clock.now += terms.retentionMilliseconds - 1;
      const replies = heldReplies();
      const pickup = await pickupAt(service, mailbox, replies);
      await expect.poll(() => pickup.taken).toEqual([first]);
      clock.now += 2;
      expect((await post(service, mailbox, later)).status).toBe(204);
      replies.release();
      await expect.poll(() => pickup.taken).toEqual([first, later]);
    },
  );

  it("does not count what waited longer than the retention its offer names toward its quota", async () => {
    const clock = { now: 1_000 };
    const { service, mailboxes, mailbox } = await serviceWithMailbox({ clock });
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const ciphertext of ciphertextsFillingQuota)
      expect((await post(service, mailbox, ciphertext)).status).toBe(204);
    clock.now += terms.retentionMilliseconds;
    expect((await post(service, mailbox, ciphertextOf(5))).status).toBe(429);
    clock.now += 1;
    expect((await post(service, mailbox, ciphertextOf(5))).status).toBe(204);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(5)]);
  });

  it.each<[string, (challenge: Uint8Array) => Promise<Uint8Array>]>([
    ["with bytes that are not the nonce", async () => new Uint8Array(32)],
    ["by opening it with another key", (challenge) => otherMailboxKey.openChallenge(challenge, defaultOrigin)],
    ["by opening it at another origin", (challenge) => mailboxKey.openChallenge(challenge, "https://other.example")],
  ])("hands nothing over on a channel that answers the challenge %s, and ends it", async (_, nonceOf) => {
    const { service, mailboxes, mailbox } = await serviceWithMailbox();
    expect((await post(service, mailbox, ciphertextOf(1))).status).toBe(204);
    const pickup = await pickupAt(service, mailbox, { nonceOf });
    await pickup.isDoneServing;
    expect(pickup.taken).toEqual([]);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(1)]);
  });

  it("hands over on a channel what waits as it opens, and each ciphertext that arrives after", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    expect((await post(service, mailbox, ciphertextOf(1))).status).toBe(204);
    const pickup = await pickupAt(service, mailbox);
    for (const fill of [2, 3]) {
      await expect.poll(() => pickup.taken).toHaveLength(fill - 1);
      expect((await post(service, mailbox, ciphertextOf(fill))).status).toBe(204);
    }
    await expect.poll(() => pickup.taken).toEqual([1, 2, 3].map((fill) => ciphertextOf(fill)));
  });

  it("hands a ciphertext over once though it arrives again while its call waits for the reply", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const replies = heldReplies();
    const pickup = await pickupAt(service, mailbox, replies);
    expect((await post(service, mailbox, ciphertextOf(1))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    expect((await post(service, mailbox, ciphertextOf(1))).status).toBe(204);
    replies.release();
    expect((await post(service, mailbox, ciphertextOf(2))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1), ciphertextOf(2)]);
  });

  it("hands a ciphertext over on each channel open at its mailbox while none has replied to it, and on none at another", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const other = await openMailbox(service, otherMailboxKey.publicKey);
    const [first, second] = [
      await pickupAt(service, mailbox, heldReplies()),
      await pickupAt(service, mailbox, heldReplies()),
    ];
    const atOther = await pickupAt(service, other, {
      nonceOf: (challenge) => otherMailboxKey.openChallenge(challenge, defaultOrigin),
    });
    expect((await post(service, mailbox, ciphertextOf(1))).status).toBe(204);
    for (const pickup of [first, second]) await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    expect((await post(service, other, ciphertextOf(2))).status).toBe(204);
    await expect.poll(() => atOther.taken).toEqual([ciphertextOf(2)]);
  });

  it("hands a channel nothing more while a call on it waits for its reply, and takes ciphertexts meanwhile", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const replies = heldReplies();
    const pickup = await pickupAt(service, mailbox, replies);
    expect((await post(service, mailbox, ciphertextOf(1))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    for (const fill of [2, 3]) expect((await post(service, mailbox, ciphertextOf(fill))).status).toBe(204);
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
      const { service, mailboxes, mailbox } = await serviceWithMailbox();
      expect((await post(service, mailbox, ciphertextOf(1))).status).toBe(204);
      const ended = await pickupAt(service, mailbox, { take });
      await expect.poll(() => ended.taken).toEqual([ciphertextOf(1)]);
      end(ended);
      await ended.isDoneServing;
      expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(1)]);
      const next = await pickupAt(service, mailbox);
      await expect.poll(() => waitingAt(mailboxes, mailbox)).toEqual([]);
      expect(next.taken).toEqual([ciphertextOf(1)]);
    },
  );

  it("serves a channel until it closes, as the challenge waits for its answer", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const pickup = await pickupAt(service, mailbox, { nonceOf: () => new Promise(() => {}) });
    pickup.close();
    await expect(pickup.isDoneServing).resolves.toBeUndefined();
  });

  it("serves a channel until it closes, as it waits for a ciphertext to arrive", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const pickup = await pickupAt(service, mailbox);
    expect((await post(service, mailbox, ciphertextOf(1))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    pickup.close();
    await expect(pickup.isDoneServing).resolves.toBeUndefined();
  });

  it("serves no channel at a key that no mailbox is opened for, nor at another path", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    for (const name of [hex.encode(otherMailboxKey.publicKey), mailbox.toUpperCase(), `${mailbox}/`, ""])
      expect(await service.channelServiceAt(`/${name}`)).toBeUndefined();
  });

  it("answers 404 to a ciphertext for a key that no mailbox is opened for", async () => {
    const { service } = await serviceWithMailbox();
    expect((await post(service, hex.encode(otherMailboxKey.publicKey), ciphertextOf(1))).status).toBe(404);
  });

  it("answers a browser's preflight for posting a ciphertext to it from another origin", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const response = await service.fetch(request(`/${mailbox}`, { method: "OPTIONS" }));
    expect(response.status).toBe(204);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "content-type",
    });
  });
});
