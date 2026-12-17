import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { answerCalls, answerTo, portChannel } from "@estoc/channel";
import { ed25519, eip191, type SignedIdentityObject, type Signer } from "@estoc/identity";
import { decodeMailboxPublicKey, MailboxKey } from "@estoc/mailbox";
import {
  type Blob,
  type DataObject,
  encodeObject,
  type Link,
  LinkValue,
  type Reader,
  readObject,
  readObjectNaming,
} from "@estoc/object";
import { peopleFunctions, peopleIn } from "@estoc/people";
import { FunctionTable, type Queryable, QueryableSnapshot } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { earliestArrivals, recordedWrittenObjects, Tasks } from "@estoc/task";
import { hex } from "@scure/base";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import { MemoryAccounts } from "../src/accounts.ts";
import { AcknowledgeAccountTask } from "../src/acknowledge-account-task.ts";
import { AcknowledgeMailboxTask } from "../src/acknowledge-mailbox-task.ts";
import {
  accountOfferSchema,
  acknowledgementSchema,
  acknowledgements,
  locations,
  type MailboxOfferData,
  type MailboxTerms,
  mailboxAcknowledgementSchema,
  mailboxOfferSchema,
  mailboxRequestSchema,
  recordedIdentityVersions,
  serviceSchema,
} from "../src/index.ts";
import { type Mailboxes, MemoryMailboxes } from "../src/mailboxes.ts";
import { proveMailboxKeyCall, takeCiphertextCall } from "../src/pickup-calls.ts";
import { type Carrier, type CarrierOptions, loadCarrier } from "../src/server.ts";
import { SignCurrentServiceTask } from "../src/sign-current-service-task.ts";
import { SqliteAccounts, SqliteMailboxes } from "../src/sqlite.ts";
import {
  actorOf,
  actorSigningBy,
  blobOf,
  dataOf,
  type FixedActor,
  identities,
  keys,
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

const alice = signer(ed25519, 1);
const wallet = signer(eip191, 2);
const device = signer(ed25519, 3);
const phone = signer(ed25519, 5);
const otherServiceSecretKey = secretKey(ed25519, 4);

const request = (path: string, init?: RequestInit) => new Request(new URL(path, "https://mail.example"), init);

const streamedPost = (path: string, body: ReadableStream<Uint8Array>) => {
  const init: RequestInit & { duplex: "half" } = { method: "POST", body, duplex: "half" };
  return request(path, init);
};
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
const signatureIn = (bundle: Reader, link: Link<unknown>) => signatures.read(link, bundle);

async function rootOf(service: Carrier) {
  const bundle = await bundleOf(await getRoot(service));
  const signature = await signatureIn(bundle, bundle.link);
  const { data } = await readObject(bundle, signature.object, serviceSchema);
  const [listedAccount, listedMailbox] = data.offers;
  assert.exists(listedAccount);
  assert.exists(listedMailbox);
  const offer = await readObject(bundle, listedAccount.link, accountOfferSchema);
  const mailboxOffer = await readObject(bundle, listedMailbox.link, mailboxOfferSchema);
  return {
    signature,
    data,
    offer,
    acceptId: offer.link,
    mailbox: { offer: mailboxOffer, acceptId: mailboxOffer.link },
  };
}

const postAcceptance = async (service: Carrier, body: Uint8Array<ArrayBuffer>) =>
  post(service, (await rootOf(service)).acceptId, body);

async function directAcceptance(offer: { readonly link: Link<unknown> }, by: Signer = alice) {
  const signature = await (await actorOf(by)).sign(offer);
  return { signature, file: encodeBundle(signature.link, signature.blobs) };
}

async function delegatedAcceptance(offer: { readonly link: Link<unknown> }) {
  const signature = await actorSigningBy(device, await publish(wallet, { agents: [device.key] })).sign(offer);
  return { signature, file: encodeBundle(signature.link, signature.blobs) };
}

async function acceptanceBy(
  agent: Signer,
  identityVersion: SignedIdentityObject,
  offer: { readonly link: Link<unknown> },
) {
  const signature = await actorSigningBy(agent, identityVersion).sign(offer);
  return encodeBundle(signature.link, signature.blobs);
}

async function acknowledgementIn(response: Response) {
  const bundle = await bundleOf(response);
  const signature = await signatureIn(bundle, bundle.link);
  return { bundle, signature, acknowledgement: await readObject(bundle, signature.object, acknowledgementSchema) };
}

describe("a carrier", () => {
  it("answers GET / with its signature over a Service at its origin, which lists its offers of an account and of mailboxes", async () => {
    const { service } = await memoryCarrier({ start: 3_000 });
    const response = await getRoot(service);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    const { signature, data, offer, mailbox } = await rootOf(service);
    expect(signature.signedIdentity.identity.link).toBe(serviceIdentity(3_000).link);
    expect(data).toEqual({
      origin: "https://mail.example",
      at: 3_000,
      offers: [new LinkValue(offer.link), new LinkValue(mailbox.offer.link)],
    });
    expect(offer.data).toEqual({ identity: new LinkValue(serviceRoot.link) });
    expect(mailbox.offer.data).toEqual({ identity: new LinkValue(serviceRoot.link), ...terms });
  });

  it("opens an account for the identity that signs its offer, and answers 201 with its signature over an acknowledgement", async () => {
    const clock = { now: 5_000 };
    const { service } = await memoryCarrier({ start: 5_000, clock });
    const { offer, acceptId } = await rootOf(service);
    const acceptance = await directAcceptance(offer);
    clock.now = 6_000;
    const response = await post(service, acceptId, acceptance.file);
    expect(response.status).toBe(201);
    const { bundle, signature, acknowledgement } = await acknowledgementIn(response);
    expect(signature.signedIdentity.identity.link).toBe(serviceIdentity(5_000).link);
    expect(acknowledgement.data).toEqual({ acceptance: new LinkValue(acceptance.signature.link), at: 6_000 });
    const read = await signatureIn(bundle, acceptance.signature.link);
    expect(read.object).toBe(offer.link);
    expect(read.signedIdentity.identity).toEqual(identities.encode(alice.key, { at: 0 }));
  });

  it("opens an account when the options it is loaded with inherit their fields", async () => {
    const queryable = memoryQueryable();
    await setUpService({ queryable });
    const options: CarrierOptions = {
      origin: "https://mail.example",
      tasks: new Tasks(queryable, () => 2_000),
      accounts: new MemoryAccounts(),
      mailboxes: new MemoryMailboxes(),
      terms,
    };
    const service = await loadCarrier(Object.create(options));
    const { file } = await directAcceptance((await rootOf(service)).offer);
    expect((await postAcceptance(service, file)).status).toBe(201);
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
      accounts: new MemoryAccounts(),
      mailboxes: new MemoryMailboxes(),
      terms: inheritedTerms,
    });
    expect((await rootOf(service)).mailbox.offer.data).toEqual({
      identity: new LinkValue(serviceRoot.link),
      retentionMilliseconds: 60_000,
      quotaBytes: 4096,
      messageLimitBytes: 512,
    });
  });

  it("opens an account for an acceptance that carries only the blobs reading it takes, in a scheme the carrier does not sign in", async () => {
    const { service } = await memoryCarrier();
    const { signature } = await directAcceptance((await rootOf(service)).offer, wallet);
    const { signedIdentity } = signature;
    const read = [blobOf(signature), blobOf(signedIdentity), ...signedIdentity.identity.blobs];
    expect((await postAcceptance(service, encodeBundle(signature.link, read))).status).toBe(201);
  });

  it("answers the same acceptance again with 200 and the acknowledgement it signed for it, and signs no other", async () => {
    const { service, queryable } = await memoryCarrier();
    const { file } = await directAcceptance((await rootOf(service)).offer);
    const first = new Uint8Array(await (await postAcceptance(service, file)).arrayBuffer());
    const recordsBefore = await recordedObjectsOf(queryable);
    const again = await postAcceptance(service, file);
    expect(again.status).toBe(200);
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(first);
    expect(await recordedObjectsOf(queryable)).toEqual(recordsBefore);
  });

  it("opens the account of someone for the signature of an agent that an identity of theirs lists", async () => {
    const { service } = await memoryCarrier();
    const { offer } = await rootOf(service);
    const acceptance = await delegatedAcceptance(offer);
    const response = await postAcceptance(service, acceptance.file);
    expect(response.status).toBe(201);
    const { bundle, acknowledgement } = await acknowledgementIn(response);
    const { acceptance: link } = acknowledgement.data;
    expect(link.link).toBe(acceptance.signature.link);
    const read = await signatureIn(bundle, link.link);
    expect(read.object).toBe(offer.link);
    expect(read.signedIdentity.identity.root.link).toBe(keys.encode(wallet.key).link);
    expect(read.key.link).toBe(keys.encode(device.key).link);
  });

  it("answers someone who accepts again, by another identity, with 200 and an acknowledgement of that acceptance", async () => {
    const { service } = await memoryCarrier();
    const { offer } = await rootOf(service);
    expect((await postAcceptance(service, (await directAcceptance(offer, wallet)).file)).status).toBe(201);
    const again = await delegatedAcceptance(offer);
    const response = await postAcceptance(service, again.file);
    expect(response.status).toBe(200);
    expect((await acknowledgementIn(response)).acknowledgement.data.acceptance.link).toBe(again.signature.link);
  });

  it("answers 403 to an agent that a later identity version of its root removed, though its identifier has an account", async () => {
    const { service, queryable } = await memoryCarrier();
    const { offer } = await rootOf(service);
    const first = await publish(wallet, { agents: [device.key, phone.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.key], at: 2_000 });
    expect((await postAcceptance(service, await acceptanceBy(phone, second, offer))).status).toBe(201);
    const recordsBefore = await recordedObjectsOf(queryable);
    const response = await postAcceptance(service, await acceptanceBy(device, first, offer));
    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/is not honored/);
    expect(await recordedObjectsOf(queryable)).toEqual(recordsBefore);
  });

  it("answers 403 to an agent that a later identity version removed, though the agent opened the account before it came", async () => {
    const { service, queryable } = await memoryCarrier();
    const { offer } = await rootOf(service);
    const removed = await publish(wallet, { agents: [device.key], at: 1_000 });
    const removedAcceptance = await acceptanceBy(device, removed, offer);
    expect((await postAcceptance(service, removedAcceptance)).status).toBe(201);
    const second = await publish(wallet, { prior: removed, agents: [phone.key], at: 2_000 });
    expect((await postAcceptance(service, await acceptanceBy(phone, second, offer))).status).toBe(200);
    expect((await postAcceptance(service, removedAcceptance)).status).toBe(403);
    const { service: again } = await memoryCarrier({ queryable });
    expect((await postAcceptance(again, removedAcceptance)).status).toBe(403);
  });

  it("answers 403 to an agent that an identity version removed, though only a request it refused carried that version", async () => {
    const { service } = await memoryCarrier();
    const { offer, mailbox } = await rootOf(service);
    const listing = await publish(wallet, { agents: [device.key], at: 1_000 });
    const listedAcceptance = await acceptanceBy(device, listing, offer);
    expect((await postAcceptance(service, listedAcceptance)).status).toBe(201);
    const removal = await publish(wallet, { prior: listing, agents: [phone.key], at: 2_000 });
    expect((await postAcceptance(service, await acceptanceBy(phone, removal, mailbox.offer))).status).toBe(400);
    expect((await postAcceptance(service, listedAcceptance)).status).toBe(403);
  });

  it("answers 403 to an agent whose body comes in only after a later identity version removed it, and signs nothing for it", async () => {
    const { service, queryable } = await memoryCarrier();
    const { offer, acceptId } = await rootOf(service);
    const removed = await publish(wallet, { agents: [device.key], at: 1_000 });
    const removedAcceptance = await acceptanceBy(device, removed, offer);
    let reportPull = () => {};
    const firstPull = new Promise<void>((resolve) => (reportPull = resolve));
    let release = () => {};
    const bodyRelease = new Promise<void>((resolve) => (release = resolve));
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          reportPull();
          await bodyRelease;
          controller.enqueue(removedAcceptance);
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const pendingResponse = service.fetch(streamedPost(`/${acceptId}`, body));
    await firstPull;
    const second = await publish(wallet, { prior: removed, agents: [phone.key], at: 2_000 });
    expect((await postAcceptance(service, await acceptanceBy(phone, second, offer))).status).toBe(201);
    const recordsBefore = await recordedObjectsOf(queryable);
    release();
    const response = await pendingResponse;
    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/is not honored/);
    expect(await recordedObjectsOf(queryable)).toEqual(recordsBefore);
  });

  it("answers two acceptances that open one account at once with 201 and 200, each acknowledged, and has seen the identity versions of both", async () => {
    const holder = taskHolder(AcknowledgeAccountTask, "outcome");
    const { service } = await memoryCarrier({ holder });
    const { offer } = await rootOf(service);
    const listing = await publish(wallet, { agents: [device.key], at: 1_000 });
    const earlier = await acceptanceBy(device, listing, offer);
    const later = await acceptanceBy(wallet, await publish(wallet, { prior: listing, at: 2_000 }), offer);
    holder.isHolding = true;
    const opener = postAcceptance(service, earlier);
    await vi.waitFor(() => expect(holder.pending).toHaveLength(1));
    const racer = postAcceptance(service, later);
    await vi.waitFor(() => expect(holder.pending).toHaveLength(2));
    holder.isHolding = false;
    holder.release();
    const openerAnswer = await opener;
    holder.release();
    const racerAnswer = await racer;
    expect([openerAnswer.status, racerAnswer.status]).toEqual([201, 200]);
    for (const [response, file] of [
      [openerAnswer, earlier],
      [racerAnswer, later],
    ] as const) {
      const { acknowledgement } = await acknowledgementIn(response);
      expect(acknowledgement.data.acceptance.link).toBe(decodeBundle(file).link);
    }
    expect((await postAcceptance(service, earlier)).status).toBe(403);
  });

  it("answers one acceptance posted twice at once with 201 and 200, each acknowledging it, and later with the acknowledgement whose signature has the least link", async () => {
    const holder = taskHolder(AcknowledgeAccountTask, "outcome");
    const { service, queryable } = await memoryCarrier({ holder });
    const { signature: acceptance, file } = await directAcceptance((await rootOf(service)).offer);
    holder.isHolding = true;
    const opener = postAcceptance(service, file);
    await vi.waitFor(() => expect(holder.pending).toHaveLength(1));
    const racer = postAcceptance(service, file);
    await vi.waitFor(() => expect(holder.pending).toHaveLength(2));
    holder.isHolding = false;
    holder.release();
    const openerAnswer = await opener;
    holder.release();
    const racerAnswer = await racer;
    expect([openerAnswer.status, racerAnswer.status]).toEqual([201, 200]);
    const answers = await Promise.all([openerAnswer, racerAnswer].map(acknowledgementIn));
    for (const { acknowledgement } of answers) expect(acknowledgement.data.acceptance.link).toBe(acceptance.link);
    const recordsBefore = await recordedObjectsOf(queryable);
    const again = await postAcceptance(service, file);
    expect(again.status).toBe(200);
    const [least] = answers.map(({ signature }) => signature.link).sort();
    expect((await acknowledgementIn(again)).signature.link).toBe(least);
    expect(await recordedObjectsOf(queryable)).toEqual(recordsBefore);
  });

  it.each<[string, (service: Carrier) => Promise<Uint8Array<ArrayBuffer>>]>([
    ["that is not a bundle", async () => new TextEncoder().encode("hello")],
    [
      "whose root is not a signature",
      async (service) => {
        const { offer } = await rootOf(service);
        return encodeBundle(offer.link, [offer]);
      },
    ],
    [
      "whose signature comes without its identity",
      async (service) => {
        const { signature } = await directAcceptance((await rootOf(service)).offer);
        return encodeBundle(signature.link, [blobOf(signature)]);
      },
    ],
    [
      "accepting another carrier's offer",
      async () => {
        const { service: other } = await memoryCarrier({ by: otherServiceSecretKey });
        return (await directAcceptance((await rootOf(other)).offer)).file;
      },
    ],
    [
      "that is the carrier's own signature over its offer",
      async (service) => (await directAcceptance((await rootOf(service)).offer, serviceSigner)).file,
    ],
  ])("answers 400 to a bundle %s, and opens no account", async (_, body) => {
    const { service, queryable } = await memoryCarrier();
    const response = await postAcceptance(service, await body(service));
    expect(response.status).toBe(400);
    expect(await response.text()).not.toBe("");
    expect(await recordedSignaturesOf(queryable)).toEqual([(await rootOf(service)).signature.link]);
  });

  it("answers 413 to a body of more than 64 KiB", async () => {
    const { service } = await memoryCarrier();
    expect((await postAcceptance(service, new Uint8Array(64 * 1024 + 1))).status).toBe(413);
  });

  it("answers 404 at an id it did not give out, and at any other path", async () => {
    const { service } = await memoryCarrier();
    const { acceptId } = await rootOf(service);
    for (const path of [
      `/sha256:${"0".repeat(64)}`,
      `/${acceptId.toUpperCase()}`,
      `/${acceptId}/`,
      "/offer",
      "/accounts",
    ])
      expect((await service.fetch(request(path, { method: "POST", body: "x" }))).status).toBe(404);
  });

  it("answers 405 to another method, saying which it takes", async () => {
    const { service } = await memoryCarrier();
    const put = await service.fetch(request("/", { method: "PUT", body: "x" }));
    expect(put.status).toBe(405);
    expect(put.headers.get("allow")).toBe("GET");
    const get = await service.fetch(request(`/${(await rootOf(service)).acceptId}`));
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
  });

  it("answers a browser's preflight for posting a bundle from another origin", async () => {
    const { service } = await memoryCarrier();
    const response = await service.fetch(request(`/${(await rootOf(service)).acceptId}`, { method: "OPTIONS" }));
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
    expect((await post(service, droppedOffer.link, (await directAcceptance(droppedOffer)).file)).status).toBe(410);
  });

  it("answers with the latest Service that its store holds, which a start elsewhere may have signed since", async () => {
    const { service, queryable } = await memoryCarrier();
    await memoryCarrier({ queryable, origin: "https://post.example", start: 9_000 });
    const { data, acceptId, offer } = await rootOf(service);
    expect(data).toMatchObject({ origin: "https://post.example", at: 9_000 });
    expect((await post(service, acceptId, (await directAcceptance(offer)).file)).status).toBe(201);
  });

  it("acknowledges as a later identity version of its root once its store holds it, without starting again", async () => {
    const { service, queryable } = await memoryCarrier();
    const later = await publish(serviceSigner, { prior: (await rootOf(service)).signature.signedIdentity, at: 2_000 });
    await queryable.store.commit({ roots: [later.link], blobs: later.blobs });
    const actor = await actorOf(alice);
    const { file } = await directAcceptance((await rootOf(service)).offer);
    const acceptanceResponse = await postAcceptance(service, file);
    expect(acceptanceResponse.status).toBe(201);
    const { signature } = await acknowledgementIn(acceptanceResponse);
    const mailbox = await openMailbox(service, actor);
    const people = peopleIn(await readingOf(queryable));
    for (const link of [signature.link, mailbox.link]) {
      const read = await signatures.read(link, queryable.store);
      expect(read.signedIdentity.link).toBe(later.link);
      expect(await people.honors(read)).toBe(true);
    }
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

describe("the store of a carrier that acknowledged an acceptance", () => {
  async function setUpAcknowledgedAcceptance() {
    const queryable = memoryQueryable();
    const signedIdentity = await setUpService({ queryable });
    const { service } = await memoryCarrier({ queryable });
    const { signature, data, offer, acceptId } = await rootOf(service);
    const acceptance = await directAcceptance(offer);
    const acknowledgement = await bundleOf(await post(service, acceptId, acceptance.file));
    return { queryable, signedIdentity, service: signature, at: data.at, acceptance, acknowledgement };
  }
  const identifier = new LinkValue(serviceRoot.link);

  it("has a location of the Service that the carrier signed", async () => {
    const { queryable, service, at } = await setUpAcknowledgedAcceptance();
    const rows = await dataOf(new QueryableSnapshot(queryable, await queryable.store.snapshot()), locations);
    expect(rows).toEqual([{ identifier, at, service: new LinkValue(service.link) }]);
  });

  it("has the acknowledgement by the acceptance it answers", async () => {
    const { queryable, acceptance, acknowledgement } = await setUpAcknowledgedAcceptance();
    const rows = await dataOf(new QueryableSnapshot(queryable, await queryable.store.snapshot()), acknowledgements);
    expect(rows).toEqual([
      { acceptance: new LinkValue(acceptance.signature.link), acknowledgement: new LinkValue(acknowledgement.link) },
    ]);
  });

  it("has the identity version that the carrier was set up with", async () => {
    const { queryable, signedIdentity } = await setUpAcknowledgedAcceptance();
    const rows = await dataOf(
      new QueryableSnapshot(queryable, await queryable.store.snapshot()),
      recordedIdentityVersions,
    );
    expect(rows).toEqual([{ identifier, signedIdentity: new LinkValue(signedIdentity.link) }]);
  });

  it("has the identity version that the acceptance carried as come a reading of the clock before the at of the acknowledgement", async () => {
    const { queryable, acceptance, acknowledgement } = await setUpAcknowledgedAcceptance();
    const { object } = await signatureIn(acknowledgement, acknowledgement.link);
    const { at } = (await readObject(acknowledgement, object, acknowledgementSchema)).data;
    const { link } = acceptance.signature.signedIdentity;
    const arrivals = earliestArrivals.rowsWhere("object", new LinkValue(link));
    expect(await dataOf(new QueryableSnapshot(queryable, await queryable.store.snapshot()), arrivals)).toEqual([
      { object: new LinkValue(link), at: at - 1 },
    ]);
  });

  it("has each signature of the carrier as written at the at of what it signs", async () => {
    const { queryable, service, at, acknowledgement } = await setUpAcknowledgedAcceptance();
    const { object } = await signatureIn(acknowledgement, acknowledgement.link);
    const acknowledged = (await readObject(acknowledgement, object, acknowledgementSchema)).data;
    const writtenAt = async (link: Link<unknown>) =>
      (
        await dataOf(
          new QueryableSnapshot(queryable, await queryable.store.snapshot()),
          recordedWrittenObjects.rowsWhere("object", new LinkValue(link)),
        )
      ).map((data) => data.at);
    expect(await writtenAt(service.link)).toEqual([at]);
    expect(await writtenAt(acknowledgement.link)).toEqual([acknowledged.at]);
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

  it("at another origin signs a new Service, which lists the offers that the one before lists", async () => {
    const { service, queryable } = await memoryCarrier();
    const before = await rootOf(service);
    const { service: moved } = await memoryCarrier({ queryable, origin: "https://post.example", start: 9_000 });
    const after = await rootOf(moved);
    expect(after.data).toEqual({ ...before.data, origin: "https://post.example", at: 9_000 });
    expect(await recordedSignaturesOf(queryable)).toEqual([before.signature.link, after.signature.link].sort());
    expect((await post(moved, after.acceptId, (await directAcceptance(after.offer)).file)).status).toBe(201);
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

  it("once its root signed a later identity version, answers with the Service it signed before, and keeps the accounts and the mailboxes it opened", async () => {
    const { service, queryable, accounts, mailboxes } = await memoryCarrier();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const mailbox = await openMailbox(service, actor);
    const before = await rootOf(service);
    const later = await publish(serviceSigner, { prior: before.signature.signedIdentity, at: 2_000 });
    await queryable.store.commit({ roots: [later.link], blobs: later.blobs });
    const { service: again } = await memoryCarrier({ queryable, accounts, mailboxes, start: 3_000 });
    const after = await rootOf(again);
    expect(after.signature.link).toBe(before.signature.link);
    const people = peopleIn(await readingOf(queryable));
    expect(await people.honors(after.signature)).toBe(true);
    await openMailbox(again, actor, keyOf(0x22));
    expect((await post(again, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    const pickup = await pickupAt(again, mailbox);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
  });

  it("once its root signed a later identity version, answers an acceptance and a request posted again with the acknowledgements it signed before, and writes nothing", async () => {
    const { service, queryable, accounts, mailboxes } = await memoryCarrier();
    const actor = await actorOf(alice);
    const before = await rootOf(service);
    const acceptance = await directAcceptance(before.offer);
    const firstAccountAcknowledgement = await acknowledgementIn(await postAcceptance(service, acceptance.file));
    const { file } = await mailboxRequest(actor, before.mailbox.offer);
    const firstMailboxAcknowledgement = await mailboxAcknowledgementIn(await postMailboxRequest(service, file));
    const sendId = hex.encode(firstMailboxAcknowledgement.acknowledgement.data.sendId);
    expect((await post(service, sendId, ciphertextOf(1))).status).toBe(204);
    const later = await publish(serviceSigner, { prior: before.signature.signedIdentity, at: 2_000 });
    await queryable.store.commit({ roots: [later.link], blobs: later.blobs });
    const { service: again } = await memoryCarrier({ queryable, accounts, mailboxes, start: 3_000 });
    const recordsBefore = await recordedObjectsOf(queryable);
    const repeatedAcceptanceResponse = await postAcceptance(again, acceptance.file);
    expect(repeatedAcceptanceResponse.status).toBe(200);
    expect((await acknowledgementIn(repeatedAcceptanceResponse)).signature.link).toBe(
      firstAccountAcknowledgement.signature.link,
    );
    const repeatedRequestResponse = await postMailboxRequest(again, file);
    expect(repeatedRequestResponse.status).toBe(200);
    const repeatedMailboxAcknowledgement = await mailboxAcknowledgementIn(repeatedRequestResponse);
    expect(repeatedMailboxAcknowledgement.signature.link).toBe(firstMailboxAcknowledgement.signature.link);
    expect(await recordedObjectsOf(queryable)).toEqual(recordsBefore);
    const pickup = await pickupAt(again, openedMailboxOf(repeatedMailboxAcknowledgement));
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

  it("on the same SQLite file keeps the accounts and the mailboxes it opened, and what waits at them", async () => {
    const path = await makeTemporaryPath();
    const before = sqliteParts(path);
    const { service } = await memoryCarrier(before);
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const mailbox = await openMailbox(service, actor);
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    before.close();
    const after = sqliteParts(path);
    onTestFinished(after.close);
    const { service: again } = await memoryCarrier({ ...after, start: 9_000 });
    expect(await acceptAccount(again, actor)).toBe(200);
    const { file } = await mailboxRequest(actor, (await rootOf(again)).mailbox.offer);
    expect((await postMailboxRequest(again, file)).status).toBe(200);
    expect((await post(again, mailbox.sendId, ciphertextOf(2))).status).toBe(204);
    const pickup = await pickupAt(again, mailbox);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1), ciphertextOf(2)]);
  });
});

function sqliteParts(path: string) {
  const backend = new BlobsBackend(nodeDatabase(path));
  const accounts = new SqliteAccounts(path);
  const mailboxes = new SqliteMailboxes(path);
  const close = () => {
    backend.close();
    accounts.close();
    mailboxes.close();
  };
  return {
    queryable: new TableQueryable(new Store(backend), new FunctionTable(peopleFunctions)),
    accounts,
    mailboxes,
    close,
  };
}

const keyOf = (fill: number) => new Uint8Array(32).fill(fill);
const mailboxKey = await MailboxKey.fromSecretKey(keyOf(0x11));
const otherMailboxKey = await MailboxKey.fromSecretKey(keyOf(0x22));
const defaultOrigin = "https://mail.example";
const ciphertextOf = (fill: number, length = 64) => new Uint8Array(length).fill(fill);

async function acceptAccount(service: Carrier, actor: FixedActor) {
  const signature = await actor.sign((await rootOf(service)).offer);
  return (await postAcceptance(service, encodeBundle(signature.link, signature.blobs))).status;
}

const openAccount = async (service: Carrier, actor: FixedActor) =>
  expect(await acceptAccount(service, actor)).toBe(201);

async function mailboxRequest(
  actor: FixedActor,
  offer: { readonly link: Link<DataObject<MailboxOfferData>> },
  key = mailboxKey.publicKey,
) {
  const request = encodeObject(mailboxRequestSchema, {
    offer: new LinkValue(offer.link),
    key,
  });
  const signature = await actor.sign(request);
  return {
    signature,
    file: encodeBundle(signature.link, [...signature.blobs, request]),
  };
}

const postMailboxRequest = async (service: Carrier, body: Uint8Array<ArrayBuffer>) =>
  post(service, (await rootOf(service)).mailbox.acceptId, body);

async function mailboxAcknowledgementIn(response: Response) {
  const bundle = await bundleOf(response);
  const signature = await signatureIn(bundle, bundle.link);
  return {
    bundle,
    signature,
    acknowledgement: await readObject(bundle, signature.object, mailboxAcknowledgementSchema),
  };
}

async function openMailbox(service: Carrier, actor: FixedActor, key = mailboxKey.publicKey) {
  const { file } = await mailboxRequest(actor, (await rootOf(service)).mailbox.offer, key);
  const response = await postMailboxRequest(service, file);
  expect(response.status).toBe(201);
  return openedMailboxOf(await mailboxAcknowledgementIn(response));
}

function openedMailboxOf({ signature, acknowledgement }: Awaited<ReturnType<typeof mailboxAcknowledgementIn>>) {
  const { sendId, pickupId } = acknowledgement.data;
  return { link: signature.link, ...acknowledgement.data, sendId: hex.encode(sendId), pickupId: hex.encode(pickupId) };
}

type OpenedMailbox = Awaited<ReturnType<typeof openMailbox>>;

async function waitingAt(mailboxes: Mailboxes, { sendId }: OpenedMailbox) {
  return (await mailboxes.waitingCiphertexts(sendId, 0)).map(({ ciphertext }) => ciphertext);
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
  { pickupId }: Pick<OpenedMailbox, "pickupId">,
  {
    nonceOf = (challenge) => mailboxKey.openChallenge(challenge, defaultOrigin),
    take = async () => {},
  }: {
    readonly nonceOf?: (challenge: Uint8Array) => Promise<Uint8Array>;
    readonly take?: (ciphertext: Uint8Array) => Promise<void>;
  } = {},
) {
  const serve = await service.channelServiceAt(`/${pickupId}`);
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

class WatchedBackend extends BlobsBackend {
  onGet: ((link: Link<unknown>) => void) | undefined;

  override async get(link: Link<unknown>): Promise<Blob | undefined> {
    this.onGet?.(link);
    return super.get(link);
  }
}

describe("a carrier whose store holds a later identity version than a request carries", () => {
  // why: before it reads a request's body, the carrier lists its Services by a snapshot, and the index
  // that lists them reads the identity versions that snapshot holds. So the store takes a later
  // version while the body comes in, for the carrier to read it in the task that answers.
  async function serviceHoldingLaterVersion(options: Parameters<typeof memoryCarrier>[0] = {}) {
    const backend = new WatchedBackend(nodeDatabase());
    const queryable = memoryQueryable(backend);
    const actor = await actorOf(alice);
    const { service } = await memoryCarrier({ ...options, queryable });
    let latest = actor.signedIdentity;
    async function holdLaterVersion(onRead: () => void) {
      const laterVersion = await publish(alice, { prior: latest, at: latest.identity.at + 1_000 });
      latest = laterVersion;
      await queryable.store.commit({ roots: [laterVersion.link], blobs: laterVersion.blobs });
      backend.onGet = (link) => {
        if (link !== laterVersion.link) return;
        backend.onGet = undefined;
        onRead();
      };
    }
    const postHoldingLaterVersion = (id: string, file: Uint8Array, onRead: () => void) => {
      const body = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            await holdLaterVersion(onRead);
            controller.enqueue(file);
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
      return service.fetch(streamedPost(`/${id}`, body));
    };
    return { service, actor, holdLaterVersion, postHoldingLaterVersion, root: await rootOf(service) };
  }

  it("signs an acknowledgement at the at of the task that answers, however long reading that version takes", async () => {
    const clock = { now: 1_000 };
    const { actor, postHoldingLaterVersion, root } = await serviceHoldingLaterVersion({ clock });
    const acceptance = await actor.sign(root.offer);
    const acceptanceFile = encodeBundle(acceptance.link, acceptance.blobs);
    const request = await mailboxRequest(actor, root.mailbox.offer);

    clock.now = 2_000;
    const account = await postHoldingLaterVersion(root.acceptId, acceptanceFile, () => {
      clock.now = 5_000;
    });
    expect(clock.now).toBe(5_000);
    expect(account.status).toBe(201);
    expect((await acknowledgementIn(account)).acknowledgement.data.at).toBe(2_000);

    clock.now = 6_000;
    const mailbox = await postHoldingLaterVersion(root.mailbox.acceptId, request.file, () => {
      clock.now = 9_000;
    });
    expect(clock.now).toBe(9_000);
    expect(mailbox.status).toBe(201);
    expect((await mailboxAcknowledgementIn(mailbox)).acknowledgement.data.at).toBe(6_000);
  });

  it("throws when reading that version fails, and answers the same request once it is read", async () => {
    const { service, actor, postHoldingLaterVersion, root } = await serviceHoldingLaterVersion();
    const failingRead = () => {
      throw new Error("the read failed");
    };
    async function postAfterFailedRead(id: string, body: Uint8Array<ArrayBuffer>) {
      await expect(postHoldingLaterVersion(id, body, failingRead)).rejects.toThrow("the read failed");
      return post(service, id, body);
    }

    const acceptance = await actor.sign(root.offer);
    const account = await postAfterFailedRead(root.acceptId, encodeBundle(acceptance.link, acceptance.blobs));
    expect(account.status).toBe(201);
    const request = await mailboxRequest(actor, root.mailbox.offer);
    const opened = await postAfterFailedRead(root.mailbox.acceptId, request.file);
    expect(opened.status).toBe(201);
  });
});

describe("a carrier's offer of mailboxes", () => {
  it("opens a mailbox under the account of whoever signs a request for one, and answers 201 with its signature over an acknowledgement", async () => {
    const clock = { now: 5_000 };
    const { service } = await memoryCarrier({ start: 5_000, clock });
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const { mailbox } = await rootOf(service);
    const { signature, file } = await mailboxRequest(actor, mailbox.offer);
    clock.now = 6_000;
    const response = await postMailboxRequest(service, file);
    expect(response.status).toBe(201);
    const { bundle, signature: acknowledgementSignature, acknowledgement } = await mailboxAcknowledgementIn(response);
    expect(acknowledgementSignature.signedIdentity.identity.link).toBe(serviceIdentity(5_000).link);
    const { sendId, pickupId } = acknowledgement.data;
    expect(acknowledgement.data).toEqual({ request: new LinkValue(signature.link), at: 6_000, sendId, pickupId });
    expect(sendId).toHaveLength(16);
    expect(pickupId).toHaveLength(16);
    expect(sendId).not.toEqual(pickupId);
    const read = await signatureIn(bundle, signature.link);
    const request = await readObject(bundle, read.object, mailboxRequestSchema);
    expect(request.data).toEqual({ offer: new LinkValue(mailbox.offer.link), key: mailboxKey.publicKey });
    expect((await readObject(bundle, request.data.offer.link, mailboxOfferSchema)).data).toEqual(mailbox.offer.data);
  });

  it("opens a mailbox for an agent that an identity of the root lists, under the account its wallet opened", async () => {
    const { service } = await memoryCarrier();
    await openAccount(service, await actorOf(wallet));
    const agent = actorSigningBy(device, await publish(wallet, { agents: [device.key] }));
    const { file } = await mailboxRequest(agent, (await rootOf(service)).mailbox.offer);
    expect((await postMailboxRequest(service, file)).status).toBe(201);
  });

  it("opens a mailbox of its own for each key that one account asks for one", async () => {
    const { service } = await memoryCarrier();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const [first, second] = [await openMailbox(service, actor, keyOf(1)), await openMailbox(service, actor, keyOf(2))];
    expect(new Set([first.sendId, first.pickupId, second.sendId, second.pickupId]).size).toBe(4);
  });

  it("answers the same request again with 200 and the acknowledgement it signed for it, and signs no other", async () => {
    const { service, queryable } = await memoryCarrier();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const { file } = await mailboxRequest(actor, (await rootOf(service)).mailbox.offer);
    const first = new Uint8Array(await (await postMailboxRequest(service, file)).arrayBuffer());
    const recordsBefore = await recordedObjectsOf(queryable);
    const again = await postMailboxRequest(service, file);
    expect(again.status).toBe(200);
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(first);
    expect(await recordedObjectsOf(queryable)).toEqual(recordsBefore);
  });

  it("answers one request posted twice at once with 201 and 200, each with the acknowledgement of the mailbox it opened", async () => {
    const holder = taskHolder(AcknowledgeMailboxTask, "outcome");
    const { service } = await memoryCarrier({ holder });
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const { file } = await mailboxRequest(actor, (await rootOf(service)).mailbox.offer);
    holder.isHolding = true;
    const opener = postMailboxRequest(service, file);
    await vi.waitFor(() => expect(holder.pending).toHaveLength(1));
    const racer = postMailboxRequest(service, file);
    await vi.waitFor(() => expect(holder.pending).toHaveLength(2));
    holder.isHolding = false;
    holder.release();
    const openerAnswer = await opener;
    holder.release();
    const racerAnswer = await racer;
    expect([openerAnswer.status, racerAnswer.status]).toEqual([201, 200]);
    const [first, second] = await Promise.all([openerAnswer, racerAnswer].map(mailboxAcknowledgementIn));
    expect(second?.signature.link).toBe(first?.signature.link);
    expect((await mailboxAcknowledgementIn(await postMailboxRequest(service, file))).signature.link).toBe(
      first?.signature.link,
    );
  });

  it("answers 403 to a request by someone who has no account, and opens no mailbox", async () => {
    const { service, queryable } = await memoryCarrier();
    const { file } = await mailboxRequest(await actorOf(alice), (await rootOf(service)).mailbox.offer);
    const response = await postMailboxRequest(service, file);
    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/has no account here/);
    expect(await recordedSignaturesOf(queryable)).toEqual([(await rootOf(service)).signature.link]);
  });

  it("answers 403 to a request by an agent that a later identity version of its root removed, though its identifier has an account", async () => {
    const { service } = await memoryCarrier();
    const { mailbox } = await rootOf(service);
    const removedAgent = actorSigningBy(device, await publish(wallet, { agents: [device.key], at: 1_000 }));
    await openAccount(service, removedAgent);
    expect(
      await acceptAccount(
        service,
        actorSigningBy(
          phone,
          await publish(wallet, { prior: removedAgent.signedIdentity, agents: [phone.key], at: 2_000 }),
        ),
      ),
    ).toBe(200);
    const response = await postMailboxRequest(service, (await mailboxRequest(removedAgent, mailbox.offer)).file);
    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/is not honored/);
  });

  it.each<[string, (service: Carrier, actor: FixedActor) => Promise<Uint8Array<ArrayBuffer>>]>([
    [
      "for the offer of an account",
      async (service, actor) => {
        const { offer } = await rootOf(service);
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: a client can name the offer of an account where the offer of a mailbox is asked for.
        return (await mailboxRequest(actor, { link: offer.link as Link<never> })).file;
      },
    ],
    [
      "for another carrier's offer of mailboxes",
      async (_, actor) => {
        const { service: other } = await memoryCarrier({ by: otherServiceSecretKey });
        return (await mailboxRequest(actor, (await rootOf(other)).mailbox.offer)).file;
      },
    ],
    [
      "that names its key in the SPKI encoding of Web Crypto, not as its 32 bytes",
      async (service, actor) => {
        const publicKey = await decodeMailboxPublicKey(mailboxKey.publicKey);
        const key = new Uint8Array(await crypto.subtle.exportKey("spki", publicKey));
        return (await mailboxRequest(actor, (await rootOf(service)).mailbox.offer, key)).file;
      },
    ],
    [
      "that is an acceptance of the offer of mailboxes",
      async (service, actor) => {
        const signature = await actor.sign((await rootOf(service)).mailbox.offer);
        return encodeBundle(signature.link, signature.blobs);
      },
    ],
  ])("answers 400 to a request %s, and opens no mailbox", async (_, body) => {
    const { service, queryable, mailboxes } = await memoryCarrier();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const recordsBefore = await recordedObjectsOf(queryable);
    const file = await body(service, actor);
    const response = await postMailboxRequest(service, file);
    expect(response.status).toBe(400);
    expect(await response.text()).not.toBe("");
    expect(await recordedObjectsOf(queryable)).toEqual(recordsBefore);
    expect(await mailboxes.mailboxOpenedBy(decodeBundle(file).link)).toBeUndefined();
  });

  it("keeps the mailboxes it opened on the terms of their offer once it offers other terms", async () => {
    const { service, queryable, accounts, mailboxes } = await memoryCarrier();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const before = await rootOf(service);
    const mailbox = await openMailbox(service, actor);
    const offeredTerms = { ...terms, messageLimitBytes: 100 };
    const { service: again } = await memoryCarrier({ queryable, accounts, mailboxes, offeredTerms, start: 9_000 });
    const after = await rootOf(again);
    expect(after.mailbox.offer.data.messageLimitBytes).toBe(100);
    expect(after.acceptId).toBe(before.acceptId);
    expect((await post(again, mailbox.sendId, ciphertextOf(1, 1_000))).status).toBe(204);
    expect(
      (await post(again, before.mailbox.acceptId, (await mailboxRequest(actor, before.mailbox.offer)).file)).status,
    ).toBe(410);
  });

  it("opens a mailbox on the terms of the offer that the latest Service lists, though another start on its store signed it", async () => {
    const { service, ...shared } = await memoryCarrier();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const { service: newer } = await memoryCarrier({
      ...shared,
      offeredTerms: { ...terms, messageLimitBytes: 100 },
      start: 9_000,
    });
    expect((await rootOf(service)).mailbox.offer.data.messageLimitBytes).toBe(100);
    const mailbox = await openMailbox(service, actor);
    expect((await post(newer, mailbox.sendId, ciphertextOf(1, 101))).status).toBe(413);
    expect((await post(service, mailbox.sendId, ciphertextOf(1, 100))).status).toBe(204);
  });

  it("started again with its clock behind takes requests for the offer that the latest Service lists, and answers 410 at its own", async () => {
    const { service, ...shared } = await memoryCarrier({ start: 5_000 });
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const { file } = await mailboxRequest(actor, (await rootOf(service)).mailbox.offer);
    const first = new Uint8Array(await (await postMailboxRequest(service, file)).arrayBuffer());
    const offeredTerms = { ...terms, messageLimitBytes: 100 };
    const { service: behind } = await memoryCarrier({ ...shared, offeredTerms, start: 1_000 });
    const again = await postMailboxRequest(behind, file);
    expect(again.status).toBe(200);
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(first);
    const mailbox = await openMailbox(behind, actor, keyOf(0x22));
    expect((await post(behind, mailbox.sendId, ciphertextOf(1, 1_000))).status).toBe(204);
    const own = encodeObject(mailboxOfferSchema, { identity: new LinkValue(serviceRoot.link), ...offeredTerms });
    expect((await post(behind, own.link, (await mailboxRequest(actor, own)).file)).status).toBe(410);
  });
});

describe("a mailbox that a carrier opened", () => {
  async function serviceWithMailbox(options: Parameters<typeof memoryCarrier>[0] = {}) {
    const run = await memoryCarrier(options);
    const actor = await actorOf(alice);
    await openAccount(run.service, actor);
    return { ...run, actor, mailbox: await openMailbox(run.service, actor) };
  }

  it("keeps a ciphertext posted to its send id, answering 204, and hands what waits over one at a time, the earliest first, dropping each at the reply to it", async () => {
    const { service, mailboxes, mailbox } = await serviceWithMailbox();
    const [first, second] = [ciphertextOf(1), ciphertextOf(2)];
    for (const ciphertext of [first, second])
      expect((await post(service, mailbox.sendId, ciphertext)).status).toBe(204);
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
      expect((await post(service, mailbox.sendId, ciphertext)).status).toBe(204);
    expect(await waitingAt(mailboxes, mailbox)).toEqual(ciphertextsFillingQuota);
  });

  it("answers 413 to a ciphertext over the size its offer names, and keeps nothing of it", async () => {
    const { service, mailboxes, mailbox } = await serviceWithMailbox();
    expect((await post(service, mailbox.sendId, ciphertextOf(1, terms.messageLimitBytes))).status).toBe(204);
    expect((await post(service, mailbox.sendId, ciphertextOf(2, terms.messageLimitBytes + 1))).status).toBe(413);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(1, terms.messageLimitBytes)]);
  });

  it("answers 429 once what waits would come to more than its quota, and takes ciphertexts again once some were replied to", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const ciphertext of ciphertextsFillingQuota)
      expect((await post(service, mailbox.sendId, ciphertext)).status).toBe(204);
    const over = await post(service, mailbox.sendId, ciphertextOf(5));
    expect(over.status).toBe(429);
    expect(await over.text()).toMatch(/holds at most 4096 bytes/);
    const replies = heldReplies();
    const pickup = await pickupAt(service, mailbox, replies);
    await expect.poll(() => pickup.taken).toHaveLength(1);
    expect((await post(service, mailbox.sendId, ciphertextOf(5))).status).toBe(429);
    replies.release();
    await expect.poll(() => pickup.taken).toHaveLength(2);
    expect((await post(service, mailbox.sendId, ciphertextOf(5))).status).toBe(204);
  });

  it("lets what waited longer than the retention its offer names wait no more, and hands it over on no channel", async () => {
    const clock = { now: 1_000 };
    const { service, mailbox } = await serviceWithMailbox({ clock });
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    clock.now += 1;
    expect((await post(service, mailbox.sendId, ciphertextOf(2))).status).toBe(204);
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
      expect((await post(service, mailbox.sendId, first)).status).toBe(204);
      clock.now += 1;
      expect((await post(service, mailbox.sendId, expired)).status).toBe(204);
      clock.now += terms.retentionMilliseconds - 1;
      const replies = heldReplies();
      const pickup = await pickupAt(service, mailbox, replies);
      await expect.poll(() => pickup.taken).toEqual([first]);
      clock.now += 2;
      expect((await post(service, mailbox.sendId, later)).status).toBe(204);
      replies.release();
      await expect.poll(() => pickup.taken).toEqual([first, later]);
    },
  );

  it("does not count what waited longer than the retention its offer names toward its quota", async () => {
    const clock = { now: 1_000 };
    const { service, mailboxes, mailbox } = await serviceWithMailbox({ clock });
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const ciphertext of ciphertextsFillingQuota)
      expect((await post(service, mailbox.sendId, ciphertext)).status).toBe(204);
    clock.now += terms.retentionMilliseconds;
    expect((await post(service, mailbox.sendId, ciphertextOf(5))).status).toBe(429);
    clock.now += 1;
    expect((await post(service, mailbox.sendId, ciphertextOf(5))).status).toBe(204);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(5)]);
  });

  it.each<[string, (challenge: Uint8Array) => Promise<Uint8Array>]>([
    ["with bytes that are not the nonce", async () => new Uint8Array(32)],
    ["by opening it with another key", (challenge) => otherMailboxKey.openChallenge(challenge, defaultOrigin)],
    ["by opening it at another origin", (challenge) => mailboxKey.openChallenge(challenge, "https://other.example")],
  ])("hands nothing over on a channel that answers the challenge %s, and ends it", async (_, nonceOf) => {
    const { service, mailboxes, mailbox } = await serviceWithMailbox();
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    const pickup = await pickupAt(service, mailbox, { nonceOf });
    await pickup.isDoneServing;
    expect(pickup.taken).toEqual([]);
    expect(await waitingAt(mailboxes, mailbox)).toEqual([ciphertextOf(1)]);
  });

  it("hands over on a channel what waits as it opens, and each ciphertext that arrives after", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    const pickup = await pickupAt(service, mailbox);
    for (const fill of [2, 3]) {
      await expect.poll(() => pickup.taken).toHaveLength(fill - 1);
      expect((await post(service, mailbox.sendId, ciphertextOf(fill))).status).toBe(204);
    }
    await expect.poll(() => pickup.taken).toEqual([1, 2, 3].map((fill) => ciphertextOf(fill)));
  });

  it("hands a ciphertext over once though it arrives again while its call waits for the reply", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const replies = heldReplies();
    const pickup = await pickupAt(service, mailbox, replies);
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    replies.release();
    expect((await post(service, mailbox.sendId, ciphertextOf(2))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1), ciphertextOf(2)]);
  });

  it("hands a ciphertext over on each channel open at its mailbox while none has replied to it, and on none at another", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    const other = await openMailbox(service, actor, otherMailboxKey.publicKey);
    const [first, second] = [
      await pickupAt(service, mailbox, heldReplies()),
      await pickupAt(service, mailbox, heldReplies()),
    ];
    const atOther = await pickupAt(service, other, {
      nonceOf: (challenge) => otherMailboxKey.openChallenge(challenge, defaultOrigin),
    });
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    for (const pickup of [first, second]) await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    expect((await post(service, other.sendId, ciphertextOf(2))).status).toBe(204);
    await expect.poll(() => atOther.taken).toEqual([ciphertextOf(2)]);
  });

  it("hands a channel nothing more while a call on it waits for its reply, and takes ciphertexts meanwhile", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const replies = heldReplies();
    const pickup = await pickupAt(service, mailbox, replies);
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    for (const fill of [2, 3]) expect((await post(service, mailbox.sendId, ciphertextOf(fill))).status).toBe(204);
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
      expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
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
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    await expect.poll(() => pickup.taken).toEqual([ciphertextOf(1)]);
    pickup.close();
    await expect(pickup.isDoneServing).resolves.toBeUndefined();
  });

  it("serves no channel at a send id, nor at an id it did not make up", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    for (const id of [mailbox.sendId, "0".repeat(32), ""])
      expect(await service.channelServiceAt(`/${id}`)).toBeUndefined();
  });

  it("serves no channel at a pickup id followed by a path", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    for (const suffix of ["/", "/arrivals"])
      expect(await service.channelServiceAt(`/${mailbox.pickupId}${suffix}`)).toBeUndefined();
  });

  it("answers 404 to a post at a pickup id", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    expect((await post(service, mailbox.pickupId, ciphertextOf(1))).status).toBe(404);
  });

  it("answers 404 at a mailbox id it did not make up", async () => {
    const { service } = await serviceWithMailbox();
    expect((await post(service, "0".repeat(32), ciphertextOf(1))).status).toBe(404);
  });

  it("answers a browser's preflight for posting a ciphertext to its send id from another origin", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const response = await service.fetch(request(`/${mailbox.sendId}`, { method: "OPTIONS" }));
    expect(response.status).toBe(204);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "content-type",
    });
  });
});
