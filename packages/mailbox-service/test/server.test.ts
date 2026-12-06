import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { answerCalls, answerTo, Caller, portChannel } from "@estoc/channel";
import { ed25519, eip191, type SignedIdentityObject, type Signer } from "@estoc/identity";
import {
  decodeObject,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  type Reader,
  readObject,
  readObjectNaming,
  schemaOf,
} from "@estoc/object";
import { peopleFunctions, peopleIn } from "@estoc/people";
import { link, schema } from "@estoc/schema";
import {
  arrivalFunctions,
  earliestArrivals,
  FunctionTable,
  recordedWrittenObjects,
  recordSchema,
  SqliteBackend,
  Store,
  Tasks,
  writtenObjectSchema,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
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
  type MailboxTerms,
  mailboxAcknowledgementSchema,
  mailboxOfferSchema,
  mailboxRequestSchema,
  mailboxServiceFunctions,
  pickupRequestSchema,
  receiptSchema,
  recordedIdentityVersions,
  serviceSchema,
} from "../src/index.ts";
import { MemoryMailboxes } from "../src/mailboxes.ts";
import { ARRIVALS_SUFFIX, arrivalCall, dropCall, pickUpCall } from "../src/pickup-calls.ts";
import { loadMailboxService, type MailboxService, type ServiceOptions } from "../src/server.ts";
import { SignCurrentServiceTask } from "../src/sign-current-service-task.ts";
import { SqliteAccounts, SqliteMailboxes } from "../src/sqlite.ts";
import {
  actorOf,
  actorSigningBy,
  bytesOf,
  dataOf,
  type FixedActor,
  identities,
  keys,
  makeTemporaryPath,
  memoryService,
  memoryStore,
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
const otherService = otherServiceSecretKey.signer;

const request = (path: string, init?: RequestInit) => new Request(new URL(path, "https://mail.example"), init);
const getRoot = (service: MailboxService) => service.fetch(request("/"));
const post = (service: MailboxService, id: string, body: Uint8Array<ArrayBuffer>) =>
  service.fetch(request(`/${id}`, { method: "POST", body }));
const bundleOf = async (response: Response) => decodeBundle(new Uint8Array(await response.arrayBuffer()));
const recordedObjectsOf = async (store: Store) => (await writtenObjectsIn(store)).sort();
async function recordedSignaturesOf(store: Store) {
  const links: Link<never>[] = [];
  for (const link of await recordedObjectsOf(store))
    if ((await readObjectNaming(store, link, signatures.schema)) !== undefined) links.push(link);
  return links;
}
const signatureIn = (bundle: Reader, link: Link<unknown>) => signatures.read(link, bundle);

async function rootOf(service: MailboxService) {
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

const postAcceptance = async (service: MailboxService, body: Uint8Array<ArrayBuffer>) =>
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

describe("a mailbox service", () => {
  it("answers GET / with its signature over a Service at its origin, which lists its offers of an account and of mailboxes", async () => {
    const { service } = await memoryService({ start: 3_000 });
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
    const { service } = await memoryService({ start: 5_000, clock });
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
    const store = memoryStore();
    await setUpService({ store });
    const options: ServiceOptions = {
      origin: "https://mail.example",
      tasks: new Tasks(store, () => 2_000),
      accounts: new MemoryAccounts(),
      mailboxes: new MemoryMailboxes(),
      terms,
    };
    const service = await loadMailboxService(Object.create(options));
    const { file } = await directAcceptance((await rootOf(service)).offer);
    expect((await postAcceptance(service, file)).status).toBe(201);
  });

  it("offers mailboxes on the terms it is loaded with, where they inherit some of their fields", async () => {
    const store = memoryStore();
    await setUpService({ store });
    const inheritedTerms: MailboxTerms = Object.assign(
      Object.create({ retentionMilliseconds: 60_000, quotaBytes: 4096 }),
      {
        messageLimitBytes: 512,
      },
    );
    const service = await loadMailboxService({
      origin: "https://mail.example",
      tasks: new Tasks(store, () => 2_000),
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

  it("opens an account for an acceptance that carries only the blobs reading it takes, in a scheme the service does not sign in", async () => {
    const { service } = await memoryService();
    const { signature } = await directAcceptance((await rootOf(service)).offer, wallet);
    const { signedIdentity } = signature;
    const read = [bytesOf(signature), bytesOf(signedIdentity), ...signedIdentity.identity.blobs];
    expect((await postAcceptance(service, encodeBundle(signature.link, read))).status).toBe(201);
  });

  it("answers the same acceptance again with 200 and the acknowledgement it signed for it, and signs no other", async () => {
    const { service, store } = await memoryService();
    const { file } = await directAcceptance((await rootOf(service)).offer);
    const first = new Uint8Array(await (await postAcceptance(service, file)).arrayBuffer());
    const recordsBefore = await recordedObjectsOf(store);
    const again = await postAcceptance(service, file);
    expect(again.status).toBe(200);
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(first);
    expect(await recordedObjectsOf(store)).toEqual(recordsBefore);
  });

  it("opens the account of someone for the signature of an agent that an identity of theirs lists", async () => {
    const { service } = await memoryService();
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
    const { service } = await memoryService();
    const { offer } = await rootOf(service);
    expect((await postAcceptance(service, (await directAcceptance(offer, wallet)).file)).status).toBe(201);
    const again = await delegatedAcceptance(offer);
    const response = await postAcceptance(service, again.file);
    expect(response.status).toBe(200);
    expect((await acknowledgementIn(response)).acknowledgement.data.acceptance.link).toBe(again.signature.link);
  });

  it("answers 403 to an agent that a later identity version of its root removed, though its identifier has an account", async () => {
    const { service, store } = await memoryService();
    const { offer } = await rootOf(service);
    const first = await publish(wallet, { agents: [device.key, phone.key], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.key], at: 2_000 });
    expect((await postAcceptance(service, await acceptanceBy(phone, second, offer))).status).toBe(201);
    const recordsBefore = await recordedObjectsOf(store);
    const response = await postAcceptance(service, await acceptanceBy(device, first, offer));
    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/is not honored/);
    expect(await recordedObjectsOf(store)).toEqual(recordsBefore);
  });

  it("answers 403 to an agent that a later identity version removed, though the agent opened the account before it came", async () => {
    const { service, store } = await memoryService();
    const { offer } = await rootOf(service);
    const removed = await publish(wallet, { agents: [device.key], at: 1_000 });
    const removedAcceptance = await acceptanceBy(device, removed, offer);
    expect((await postAcceptance(service, removedAcceptance)).status).toBe(201);
    const second = await publish(wallet, { prior: removed, agents: [phone.key], at: 2_000 });
    expect((await postAcceptance(service, await acceptanceBy(phone, second, offer))).status).toBe(200);
    expect((await postAcceptance(service, removedAcceptance)).status).toBe(403);
    const { service: again } = await memoryService({ store });
    expect((await postAcceptance(again, removedAcceptance)).status).toBe(403);
  });

  it("answers 403 to an agent that an identity version removed, though only a request it refused carried that version", async () => {
    const { service } = await memoryService();
    const { offer, mailbox } = await rootOf(service);
    const listing = await publish(wallet, { agents: [device.key], at: 1_000 });
    const listedAcceptance = await acceptanceBy(device, listing, offer);
    expect((await postAcceptance(service, listedAcceptance)).status).toBe(201);
    const removal = await publish(wallet, { prior: listing, agents: [phone.key], at: 2_000 });
    expect((await postAcceptance(service, await acceptanceBy(phone, removal, mailbox.offer))).status).toBe(400);
    expect((await postAcceptance(service, listedAcceptance)).status).toBe(403);
  });

  it("answers 403 to an agent whose body comes in only after a later identity version removed it, and signs nothing for it", async () => {
    const { service, store } = await memoryService();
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
    const pendingResponse = service.fetch(
      request(`/${acceptId}`, { method: "POST", body, duplex: "half" } as RequestInit),
    );
    await firstPull;
    const second = await publish(wallet, { prior: removed, agents: [phone.key], at: 2_000 });
    expect((await postAcceptance(service, await acceptanceBy(phone, second, offer))).status).toBe(201);
    const recordsBefore = await recordedObjectsOf(store);
    release();
    const response = await pendingResponse;
    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/is not honored/);
    expect(await recordedObjectsOf(store)).toEqual(recordsBefore);
  });

  it("answers two acceptances that open one account at once with 201 and 200, each acknowledged, and has seen the identity versions of both", async () => {
    const holder = taskHolder(AcknowledgeAccountTask, "outcome");
    const { service } = await memoryService({ holder });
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
    const { service, store } = await memoryService({ holder });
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
    const recordsBefore = await recordedObjectsOf(store);
    const again = await postAcceptance(service, file);
    expect(again.status).toBe(200);
    const [least] = answers.map(({ signature }) => signature.link).sort();
    expect((await acknowledgementIn(again)).signature.link).toBe(least);
    expect(await recordedObjectsOf(store)).toEqual(recordsBefore);
  });

  it.each<[string, (service: MailboxService) => Promise<Uint8Array<ArrayBuffer>>]>([
    ["that is not a bundle", async () => new TextEncoder().encode("hello")],
    [
      "whose root is not a signature",
      async (service) => {
        const { offer } = await rootOf(service);
        return encodeBundle(offer.link, [offer.bytes]);
      },
    ],
    [
      "whose signature comes without its identity",
      async (service) => {
        const { signature } = await directAcceptance((await rootOf(service)).offer);
        return encodeBundle(signature.link, [bytesOf(signature)]);
      },
    ],
    [
      "accepting another service's offer",
      async () => {
        const { service: other } = await memoryService({ by: otherServiceSecretKey });
        return (await directAcceptance((await rootOf(other)).offer)).file;
      },
    ],
    [
      "that is the service's own signature over its offer",
      async (service) => (await directAcceptance((await rootOf(service)).offer, serviceSigner)).file,
    ],
  ])("answers 400 to a bundle %s, and opens no account", async (_, body) => {
    const { service, store } = await memoryService();
    const response = await postAcceptance(service, await body(service));
    expect(response.status).toBe(400);
    expect(await response.text()).not.toBe("");
    expect(await recordedSignaturesOf(store)).toEqual([(await rootOf(service)).signature.link]);
  });

  it("answers 413 to a body of more than 64 KiB", async () => {
    const { service } = await memoryService();
    expect((await postAcceptance(service, new Uint8Array(64 * 1024 + 1))).status).toBe(413);
  });

  it("answers 404 at an id it did not give out, and at any other path", async () => {
    const { service } = await memoryService();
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
    const { service } = await memoryService();
    const put = await service.fetch(request("/", { method: "PUT", body: "x" }));
    expect(put.status).toBe(405);
    expect(put.headers.get("allow")).toBe("GET");
    const get = await service.fetch(request(`/${(await rootOf(service)).acceptId}`));
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
  });

  it("answers a browser's preflight for posting a bundle from another origin", async () => {
    const { service } = await memoryService();
    const response = await service.fetch(request(`/${(await rootOf(service)).acceptId}`, { method: "OPTIONS" }));
    expect(response.status).toBe(204);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST",
      "access-control-allow-headers": "content-type",
    });
  });

  it("answers 410 at the id of an offer that only an earlier Service of its lists", async () => {
    const { service, store } = await memoryService({ start: 3_000 });
    const droppedSchema = schema("Dropped offer", { identity: link() });
    const droppedOffer = encodeObject(droppedSchema, { identity: new LinkValue(serviceRoot.link) });
    const asService = await serviceActor(3_000);
    const earlier = encodeObject(serviceSchema, {
      origin: "https://mail.example",
      at: 2_000,
      offers: [new LinkValue(droppedOffer.link)],
    });
    const signature = await asService.sign(earlier);
    const blobs = [...signature.blobs, earlier.bytes, droppedOffer.bytes, ...droppedSchema.blobs];
    await store.commit({ roots: [signature.link], blobs });
    expect((await post(service, droppedOffer.link, (await directAcceptance(droppedOffer)).file)).status).toBe(410);
  });

  it("answers with the latest Service that its store holds, which a start elsewhere may have signed since", async () => {
    const { service, store } = await memoryService();
    await memoryService({ store, origin: "https://post.example", start: 9_000 });
    const { data, acceptId, offer } = await rootOf(service);
    expect(data).toMatchObject({ origin: "https://post.example", at: 9_000 });
    expect((await post(service, acceptId, (await directAcceptance(offer)).file)).status).toBe(201);
  });

  it("acknowledges as a crisis of its root once another start on its store signed a Service as it, without starting again", async () => {
    const { service, store, accounts, mailboxes } = await memoryService();
    const crisis = await publish(serviceSigner, {
      prior: (await rootOf(service)).signature.signedIdentity,
      isCrisis: true,
      at: 2_000,
    });
    await store.commit({ roots: [crisis.link], blobs: crisis.blobs });
    await memoryService({ store, accounts, mailboxes, start: 3_000 });
    const actor = await actorOf(alice);
    const { file } = await directAcceptance((await rootOf(service)).offer);
    const acceptanceResponse = await postAcceptance(service, file);
    expect(acceptanceResponse.status).toBe(201);
    const { signature } = await acknowledgementIn(acceptanceResponse);
    const mailbox = await openMailbox(service, actor);
    const people = peopleIn(await readingOf(store));
    for (const link of [signature.link, mailbox.link]) {
      const read = await signatures.read(link, store);
      expect(read.signedIdentity.link).toBe(crisis.link);
      expect(await people.honors(read)).toBe(true);
    }
  });

  it("answers with the Service whose signature has the greater link, of two at the same at, whichever its store took first", async () => {
    const [first, second] = [await memoryService(), await memoryService()];
    const { data } = await rootOf(first.service);
    const origins = ["https://one.example", "https://two.example"];
    const [greater, lesser] = await signedAtOrigins({ ...data, at: 9_000 }, origins);
    assert.exists(greater);
    assert.exists(lesser);
    for (const { object, signature } of [greater, lesser])
      await first.store.commit({ roots: [signature.link], blobs: [...signature.blobs, object.bytes] });
    for (const { object, signature } of [lesser, greater])
      await second.store.commit({ roots: [signature.link], blobs: [...signature.blobs, object.bytes] });
    for (const { service } of [first, second])
      expect((await rootOf(service)).signature.link).toBe(greater.signature.link);
  });

  it("answers alike from two starts at once on one store, at two origins, though both sign the same at", async () => {
    const holder = taskHolder(SignCurrentServiceTask, "outcome");
    const store = memoryStore();
    await setUpService({ store, start: 10_000 });
    holder.isHolding = true;
    const starting = ["https://one.example", "https://two.example"].map((origin) =>
      memoryService({ store, holder, origin, start: 10_000 }),
    );
    await vi.waitFor(() => expect(holder.pending).toHaveLength(2));
    holder.release();
    holder.release();
    const starts = await Promise.all(starting);
    const serviceSignatures = await Promise.all(
      (await recordedSignaturesOf(store)).map((link) => signatures.read(link, store)),
    );
    const ats = await Promise.all(
      serviceSignatures.map(async ({ object }) => (await readObject(store, object, serviceSchema)).data.at),
    );
    expect(ats).toEqual([10_000, 10_000]);
    const [one, two] = await Promise.all(starts.map(({ service }) => rootOf(service)));
    expect(one?.signature.link).toBe(two?.signature.link);
  });

  it("refuses to start at a url that is not an origin", async () => {
    await expect(memoryService({ origin: "https://mail.example/inbox" })).rejects.toThrow(/is not an origin/);
  });

  it("refuses to start at an origin that its client reaches no service at, and signs no Service that names it", async () => {
    const store = memoryStore();
    await memoryService({ store });
    const signed = await recordedSignaturesOf(store);
    await expect(memoryService({ store, origin: "wss://mail.example", start: 5_000 })).rejects.toThrow(
      /reached over https/,
    );
    expect(await recordedSignaturesOf(store)).toEqual(signed);
  });
});

describe("the store of a mailbox service that acknowledged an acceptance", () => {
  async function setUpAcknowledgedAcceptance() {
    const store = memoryStore();
    const signedIdentity = await setUpService({ store });
    const { service } = await memoryService({ store });
    const { signature, data, offer, acceptId } = await rootOf(service);
    const acceptance = await directAcceptance(offer);
    const acknowledgement = await bundleOf(await post(service, acceptId, acceptance.file));
    return { store, signedIdentity, service: signature, at: data.at, acceptance, acknowledgement };
  }
  const identifier = new LinkValue(serviceRoot.link);

  it("has a location of the Service that the service signed", async () => {
    const { store, service, at } = await setUpAcknowledgedAcceptance();
    const rows = await dataOf(locations.boundTo(await store.snapshot()));
    expect(rows).toEqual([{ identifier, at, service: new LinkValue(service.link) }]);
  });

  it("has the acknowledgement by the acceptance it answers", async () => {
    const { store, acceptance, acknowledgement } = await setUpAcknowledgedAcceptance();
    const rows = await dataOf(acknowledgements.boundTo(await store.snapshot()));
    expect(rows).toEqual([
      { acceptance: new LinkValue(acceptance.signature.link), acknowledgement: new LinkValue(acknowledgement.link) },
    ]);
  });

  it("has the identity version that the service was set up with", async () => {
    const { store, signedIdentity } = await setUpAcknowledgedAcceptance();
    const rows = await dataOf(recordedIdentityVersions.boundTo(await store.snapshot()));
    expect(rows).toEqual([{ identifier, signedIdentity: new LinkValue(signedIdentity.link) }]);
  });

  it("has the identity version that the acceptance carried as come a reading of the clock before the at of the acknowledgement", async () => {
    const { store, acceptance, acknowledgement } = await setUpAcknowledgedAcceptance();
    const { object } = await signatureIn(acknowledgement, acknowledgement.link);
    const { at } = (await readObject(acknowledgement, object, acknowledgementSchema)).data;
    const { link } = acceptance.signature.signedIdentity;
    const arrivals = earliestArrivals.boundTo(await store.snapshot());
    expect(await dataOf(arrivals.rowsWhere("object", new LinkValue(link)))).toEqual([
      { object: new LinkValue(link), at: at - 1 },
    ]);
  });

  it("has each signature of the service as written at the at of what it signs", async () => {
    const { store, service, at, acknowledgement } = await setUpAcknowledgedAcceptance();
    const { object } = await signatureIn(acknowledgement, acknowledgement.link);
    const acknowledged = (await readObject(acknowledgement, object, acknowledgementSchema)).data;
    const writtenAt = async (link: Link<unknown>) =>
      (
        await dataOf(recordedWrittenObjects.rowsWhere("object", new LinkValue(link)).boundTo(await store.snapshot()))
      ).map((data) => data.at);
    expect(await writtenAt(service.link)).toEqual([at]);
    expect(await writtenAt(acknowledgement.link)).toEqual([acknowledged.at]);
  });
});

describe("a mailbox service started on a store that records one identity version of its root", () => {
  it("signs as it, so a signature by an agent it lists is still honored", async () => {
    const store = memoryStore();
    const agent = signer(ed25519, 21);
    const listing = await publish(serviceSigner, { agents: [agent.key], at: 500 });
    await recordIdentityVersion(store, listing, 500);
    await recordSecretKey(store);
    const { service } = await memoryService({ store });
    const { signature, offer } = await rootOf(service);
    expect(signature.signedIdentity.link).toBe(listing.link);
    const people = peopleIn(await readingOf(store));
    expect(await people.honors(await actorSigningBy(agent, listing).sign(offer))).toBe(true);
  });

  it("refuses to start when its store records the Secret Key of an agent that it lists and not of its root", async () => {
    const store = memoryStore();
    const agent = secretKey(ed25519, 21);
    const listing = await publish(serviceSigner, { agents: [agent.signer.key], at: 500 });
    await recordIdentityVersion(store, listing, 500);
    await recordSecretKey(store, agent);
    await expect(memoryService({ store })).rejects.toThrow(`the store records no Secret Key of ${serviceRoot.link}`);
  });

  it("signs as it where it is a crisis, and answers with the Service it signed", async () => {
    const store = memoryStore();
    const first = await publish(serviceSigner, { at: 500 });
    const crisis = await publish(serviceSigner, { prior: first, isCrisis: true, at: 600 });
    await recordIdentityVersion(store, crisis, 600);
    await recordSecretKey(store);
    const { service } = await memoryService({ store });
    expect((await getRoot(service)).status).toBe(200);
    expect((await rootOf(service)).signature.signedIdentity.link).toBe(crisis.link);
  });
});

describe("a mailbox service started again", () => {
  it("answers with the same Service when its origin and its offer are as they were", async () => {
    const { service, store } = await memoryService();
    const first = new Uint8Array(await (await getRoot(service)).arrayBuffer());
    const { service: again } = await memoryService({ store, start: 9_000 });
    expect(new Uint8Array(await (await getRoot(again)).arrayBuffer())).toEqual(first);
    expect(await recordedSignaturesOf(store)).toHaveLength(1);
  });

  it("at another origin signs a new Service, which lists the offers that the one before lists", async () => {
    const { service, store } = await memoryService();
    const before = await rootOf(service);
    const { service: moved } = await memoryService({ store, origin: "https://post.example", start: 9_000 });
    const after = await rootOf(moved);
    expect(after.data).toEqual({ ...before.data, origin: "https://post.example", at: 9_000 });
    expect(await recordedSignaturesOf(store)).toEqual([before.signature.link, after.signature.link].sort());
    expect((await post(moved, after.acceptId, (await directAcceptance(after.offer)).file)).status).toBe(201);
  });

  it("signs as the current identity version of its root, and writes nothing but its signature over the new Service", async () => {
    const { service, store } = await memoryService();
    const before = await rootOf(service);
    const recordsBefore = await recordedObjectsOf(store);
    const { service: moved } = await memoryService({ store, origin: "https://post.example", start: 9_000 });
    const after = await rootOf(moved);
    expect(after.data.origin).toBe("https://post.example");
    expect(after.signature.signedIdentity.link).toBe(before.signature.signedIdentity.link);
    expect(await recordedObjectsOf(store)).toEqual([...recordsBefore, after.signature.link].sort());
  });

  it("signs a new Service as the identity version its store held when it began to start, and as a crisis of its root that the store takes in while it starts only when started again", async () => {
    const first = await publish(serviceSigner, { at: 100 });
    const crisis = await publish(serviceSigner, { prior: first, isCrisis: true, at: 200 });
    const store = memoryStore();
    await recordIdentityVersion(store, first, 100);
    await recordSecretKey(store);
    await memoryService({ store, start: 1_000 });

    const holder = taskHolder(SignCurrentServiceTask, "reading");
    holder.isHolding = true;
    const starting = memoryService({ store, holder, origin: "https://post.example", start: 2_000 });
    await vi.waitFor(() => expect(holder.pending).toHaveLength(1));
    await store.commit({ roots: [crisis.link], blobs: crisis.blobs });
    holder.release();
    await starting;

    const signedAtStart = (await writtenObjectsIn(store)).at(-1);
    assert.exists(signedAtStart);
    const signature = await signatures.read(signedAtStart, store);
    expect(signature.signedIdentity.link).toBe(first.link);
    expect((await readObject(store, signature.object, serviceSchema)).data).toMatchObject({
      origin: "https://post.example",
      at: 2_000,
    });
    const arrivals = earliestArrivals.boundTo(await store.snapshot());
    expect(await dataOf(arrivals.rowsWhere("object", new LinkValue(crisis.link)))).toEqual([]);

    const startedAgain = await memoryService({ store, origin: "https://post.example", start: 3_000 });
    expect((await rootOf(startedAgain.service)).signature.signedIdentity.link).toBe(crisis.link);
  });

  it("once its root signed a crisis, signs as it, and keeps the accounts and the mailboxes it opened", async () => {
    const { service, store, accounts, mailboxes } = await memoryService();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const mailbox = await openMailbox(service, actor);
    const before = await rootOf(service);
    const crisis = await publish(serviceSigner, { prior: before.signature.signedIdentity, isCrisis: true, at: 2_000 });
    await store.commit({ roots: [crisis.link], blobs: crisis.blobs });
    const { service: again } = await memoryService({ store, accounts, mailboxes, start: 3_000 });
    const after = await rootOf(again);
    expect(after.signature.signedIdentity.link).toBe(crisis.link);
    expect(after.acceptId).toBe(before.acceptId);
    const people = peopleIn(await readingOf(store));
    expect(await people.honors(after.signature)).toBe(true);
    await openMailbox(again, actor, keyOf(0x22));
    expect((await post(again, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    expect(await queueAt(again, mailbox, actor)).toEqual([ciphertextOf(1)]);
  });

  it("once its root signed a crisis, answers an acceptance and a request posted again with their acknowledgements signed again as it", async () => {
    const { service, store, accounts, mailboxes } = await memoryService();
    const actor = await actorOf(alice);
    const before = await rootOf(service);
    const acceptance = await directAcceptance(before.offer);
    const firstAccountAcknowledgement = await acknowledgementIn(await postAcceptance(service, acceptance.file));
    const { file } = await mailboxRequest(actor, before.mailbox.offer);
    const firstMailboxAcknowledgement = await mailboxAcknowledgementIn(await postMailboxRequest(service, file));
    const sendId = hex.encode(firstMailboxAcknowledgement.acknowledgement.data.sendId);
    expect((await post(service, sendId, ciphertextOf(1))).status).toBe(204);
    const crisis = await publish(serviceSigner, { prior: before.signature.signedIdentity, isCrisis: true, at: 2_000 });
    await store.commit({ roots: [crisis.link], blobs: crisis.blobs });
    const { service: again } = await memoryService({ store, accounts, mailboxes, start: 3_000 });
    const repeatedAcceptanceResponse = await postAcceptance(again, acceptance.file);
    expect(repeatedAcceptanceResponse.status).toBe(200);
    const renewedAccountAcknowledgement = await acknowledgementIn(repeatedAcceptanceResponse);
    const repeatedRequestResponse = await postMailboxRequest(again, file);
    expect(repeatedRequestResponse.status).toBe(200);
    const renewedMailboxAcknowledgement = await mailboxAcknowledgementIn(repeatedRequestResponse);
    const people = peopleIn(await readingOf(store));
    for (const [renewal, first] of [
      [renewedAccountAcknowledgement, firstAccountAcknowledgement],
      [renewedMailboxAcknowledgement, firstMailboxAcknowledgement],
    ] as const) {
      expect(renewal.signature.object).toBe(first.signature.object);
      expect(renewal.signature.signedIdentity.link).toBe(crisis.link);
      expect(await people.honors(renewal.signature)).toBe(true);
    }
    const recordsBefore = await recordedObjectsOf(store);
    expect((await acknowledgementIn(await postAcceptance(again, acceptance.file))).signature.link).toBe(
      renewedAccountAcknowledgement.signature.link,
    );
    expect(await recordedObjectsOf(store)).toEqual(recordsBefore);
    const mailbox = openedMailboxOf(renewedMailboxAcknowledgement);
    expect(await queueAt(again, mailbox, actor)).toEqual([ciphertextOf(1)]);
  });

  it("once an identity version of its root follows the crisis, answers an acceptance and a request posted again with the signatures it made as the crisis", async () => {
    const { service, store, accounts, mailboxes } = await memoryService();
    const before = await rootOf(service);
    const acceptances = await Promise.all(
      [alice, device, phone, signer(ed25519, 6), signer(ed25519, 7), signer(ed25519, 8)].map((by) =>
        directAcceptance(before.offer, by),
      ),
    );
    for (const { file } of acceptances) expect((await postAcceptance(service, file)).status).toBe(201);
    const { file: requestFile } = await mailboxRequest(await actorOf(alice), before.mailbox.offer);
    expect((await postMailboxRequest(service, requestFile)).status).toBe(201);
    const crisis = await publish(serviceSigner, { prior: before.signature.signedIdentity, isCrisis: true, at: 2_000 });
    await store.commit({ roots: [crisis.link], blobs: crisis.blobs });
    const { service: again } = await memoryService({ store, accounts, mailboxes, start: 3_000 });
    const answers = async () => [
      ...(await Promise.all(
        acceptances.map(async ({ file }) => (await acknowledgementIn(await postAcceptance(again, file))).signature),
      )),
      (await mailboxAcknowledgementIn(await postMailboxRequest(again, requestFile))).signature,
    ];
    const crisisSignatures = await answers();
    for (const { signedIdentity } of crisisSignatures) expect(signedIdentity.link).toBe(crisis.link);
    const records = await recordedObjectsOf(store);

    const laterIdentityVersion = await publish(serviceSigner, { prior: crisis, agents: [otherService.key], at: 4_000 });
    await store.commit({
      roots: [laterIdentityVersion.link],
      blobs: laterIdentityVersion.blobs,
    });
    expect((await answers()).map(({ link }) => link)).toEqual(crisisSignatures.map(({ link }) => link));
    expect(await recordedObjectsOf(store)).toEqual(records);
  });

  it("at another origin with its clock behind signs a Service earlier than the one before, which stays the latest", async () => {
    const { service, store } = await memoryService({ start: 5_000 });
    const before = await rootOf(service);
    const { service: movedService } = await memoryService({ store, origin: "https://post.example", start: 1_000 });
    expect((await rootOf(movedService)).data).toEqual(before.data);
    const serviceSignatures = await Promise.all(
      (await recordedSignaturesOf(store)).map((link) => signatures.read(link, store)),
    );
    const services = await Promise.all(
      serviceSignatures.map(async ({ object }) => (await readObject(store, object, serviceSchema)).data),
    );
    expect(services).toContainEqual({ ...before.data, origin: "https://post.example", at: 1_000 });
  });

  it("on the same SQLite file keeps the accounts and the mailboxes it opened, and what waits at them", async () => {
    const path = await makeTemporaryPath();
    const before = sqliteParts(path);
    const { service } = await memoryService(before);
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const mailbox = await openMailbox(service, actor);
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    before.close();
    const after = sqliteParts(path);
    onTestFinished(after.close);
    const { service: again } = await memoryService({ ...after, start: 9_000 });
    expect(await acceptAccount(again, actor)).toBe(200);
    const { file } = await mailboxRequest(actor, (await rootOf(again)).mailbox.offer);
    expect((await postMailboxRequest(again, file)).status).toBe(200);
    expect((await post(again, mailbox.sendId, ciphertextOf(2))).status).toBe(204);
    expect(await queueAt(again, mailbox, actor)).toEqual([ciphertextOf(1), ciphertextOf(2)]);
  });
});

function sqliteParts(path: string) {
  const backend = new SqliteBackend(nodeDatabases({ blobsFile: { path } }));
  const accounts = new SqliteAccounts(path);
  const mailboxes = new SqliteMailboxes(path);
  const close = () => {
    backend.close();
    accounts.close();
    mailboxes.close();
  };
  return {
    store: new Store(backend, new FunctionTable([...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions])),
    accounts,
    mailboxes,
    close,
  };
}

const bob = signer(ed25519, 6);
const keyOf = (fill: number) => new Uint8Array(32).fill(fill);
const ciphertextOf = (fill: number, length = 64) => new Uint8Array(length).fill(fill);

async function acceptAccount(service: MailboxService, actor: FixedActor) {
  const signature = await actor.sign((await rootOf(service)).offer);
  return (await postAcceptance(service, encodeBundle(signature.link, signature.blobs))).status;
}

const openAccount = async (service: MailboxService, actor: FixedActor) =>
  expect(await acceptAccount(service, actor)).toBe(201);

async function mailboxRequest(actor: FixedActor, offer: { readonly link: Link<unknown> }, key = keyOf(0x11)) {
  const request = encodeObject(mailboxRequestSchema, { offer: new LinkValue(offer.link as Link<never>), key });
  const signature = await actor.sign(request);
  return {
    signature,
    file: encodeBundle(signature.link, [...signature.blobs, request.bytes]),
  };
}

const postMailboxRequest = async (service: MailboxService, body: Uint8Array<ArrayBuffer>) =>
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

async function openMailbox(service: MailboxService, actor: FixedActor, key = keyOf(0x11)) {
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

async function signedFileOf(object: EncodedObject, actor: FixedActor) {
  const signature = await actor.sign(object);
  return encodeBundle(signature.link, [...signature.blobs, object.bytes]);
}

const pickupRequest = (actor: FixedActor, mailbox: Pick<OpenedMailbox, "request">) =>
  signedFileOf(encodeObject(pickupRequestSchema, { mailbox: mailbox.request }), actor);

function receipt(actor: FixedActor, mailbox: Pick<OpenedMailbox, "request">, ciphertext: Uint8Array) {
  const object = encodeObject(receiptSchema, {
    mailbox: mailbox.request,
    ciphertext: new LinkValue<Uint8Array>(linkOf(ciphertext)),
  });
  return signedFileOf(object, actor);
}

async function pickupCallerAt(service: MailboxService, { pickupId }: OpenedMailbox) {
  const serve = await service.channelServiceAt(`/${pickupId}`);
  assert.exists(serve);
  const { port1, port2 } = new MessageChannel();
  const channel = portChannel(port1);
  onTestFinished(() => channel.close());
  void serve(portChannel(port2));
  return new Caller(channel);
}

async function queueAt(
  service: MailboxService,
  mailbox: OpenedMailbox,
  actor: FixedActor,
  receipts: readonly Uint8Array[] = [],
) {
  const caller = await pickupCallerAt(service, mailbox);
  for (const ciphertext of receipts)
    await caller.call(dropCall, { receipt: await receipt(actor, mailbox, ciphertext) });
  return (await caller.call(pickUpCall, { request: await pickupRequest(actor, mailbox) })).ciphertexts;
}

async function arrivalCallsAt(
  service: MailboxService,
  { pickupId }: OpenedMailbox,
  answer: () => Promise<Record<string, never>> = async () => ({}),
) {
  const serve = await service.channelServiceAt(`/${pickupId}${ARRIVALS_SUFFIX}`);
  assert.exists(serve);
  const { port1, port2 } = new MessageChannel();
  const [answeringEnd, callingEnd] = [portChannel(port1), portChannel(port2)];
  onTestFinished(() => answeringEnd.close());
  let count = 0;
  const isDoneAnswering = answerCalls(answeringEnd, [
    answerTo(arrivalCall, () => {
      count += 1;
      return answer();
    }),
  ]);
  let replyCount = 0;
  const isDoneServing = serve({
    send: (message) => callingEnd.send(message),
    receive: (onMessage, onClose) =>
      callingEnd.receive((reply) => {
        replyCount += 1;
        onMessage(reply);
      }, onClose),
    close: () => callingEnd.close(),
  });
  return {
    isDoneServing,
    close: () => answeringEnd.close(),
    // why: a test goes on once the service was given a reply, and not once the call of it came, as the
    // service makes its next call by then: a call it makes for a reply is made in the turn that gave it.
    waitForReplies: (expectedCount: number) => expect.poll(() => replyCount).toBe(expectedCount),
    // why: the end that calls is closed, rather than the one that answers, as a channel gives an end
    // what the other sent before it closed, so that each call made by then is counted.
    async countOnceClosed() {
      callingEnd.close();
      await isDoneAnswering;
      return count;
    },
  };
}

class InterruptedBackend extends SqliteBackend {
  isInterrupted = false;

  override async put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<number> {
    if (this.isInterrupted && recordsWrittenObject(blobs)) {
      this.isInterrupted = false;
      throw new Error("the write was interrupted");
    }
    return super.put(blobs);
  }
}

function recordsWrittenObject(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): boolean {
  return [...blobs.values()].some((bytes) => {
    if (!isWrittenTo(recordSchema.link, bytes)) return false;
    const statement = blobs.get(decodeObject(bytes, recordSchema).data.object.link);
    return statement !== undefined && isWrittenTo(writtenObjectSchema.link, statement);
  });
}

function isWrittenTo(schema: Link<unknown>, bytes: Uint8Array): boolean {
  try {
    return schemaOf(bytes) === schema;
  } catch {
    return false;
  }
}

describe("a mailbox service whose store failed to take an acknowledgement signed again", () => {
  it("holds no signature from the interrupted request, then records one when the request is posted again, and once however often it is posted after", async () => {
    const backend = new InterruptedBackend(nodeDatabases());
    const store = memoryStore(backend);
    const { service, accounts, mailboxes } = await memoryService({ store });
    const actor = await actorOf(alice);
    const before = await rootOf(service);
    await openAccount(service, actor);
    const { file } = await mailboxRequest(actor, before.mailbox.offer);
    const first = await mailboxAcknowledgementIn(await postMailboxRequest(service, file));
    const crisis = await publish(serviceSigner, { prior: before.signature.signedIdentity, isCrisis: true, at: 2_000 });
    await store.commit({ roots: [crisis.link], blobs: crisis.blobs });
    const { service: again } = await memoryService({ store, accounts, mailboxes, start: 3_000 });

    backend.isInterrupted = true;
    await expect(postMailboxRequest(again, file)).rejects.toThrow("the write was interrupted");
    const heldAtInterruption = await (await store.snapshot()).members();
    const recordedAtInterruption = await writtenObjectsIn(store);
    const renewal = await mailboxAcknowledgementIn(await postMailboxRequest(again, file));
    expect(renewal.signature.link).not.toBe(first.signature.link);
    expect(heldAtInterruption).not.toContain(renewal.signature.link);
    expect(recordedAtInterruption).not.toContain(renewal.signature.link);
    const records = await writtenObjectsIn(store);
    expect(records).toContain(renewal.signature.link);
    expect((await mailboxAcknowledgementIn(await postMailboxRequest(again, file))).signature.link).toBe(
      renewal.signature.link,
    );
    expect(await writtenObjectsIn(store)).toEqual(records);
  });
});

class WatchedBackend extends SqliteBackend {
  onGet: ((link: Link<unknown>) => void) | undefined;

  override async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    this.onGet?.(link);
    return super.get(link);
  }
}

describe("a mailbox service whose store holds a later identity version than a request carries", () => {
  // why: before it reads a request's body, the service lists its Services by a snapshot, and the index
  // that lists them reads the identity versions that snapshot holds. So the store takes a later
  // version while the body comes in, for the service to read it in the task that answers.
  async function serviceHoldingLaterVersion(options: Parameters<typeof memoryService>[0] = {}) {
    const backend = new WatchedBackend(nodeDatabases());
    const store = memoryStore(backend);
    const actor = await actorOf(alice);
    const { service } = await memoryService({ ...options, store });
    let latest = actor.signedIdentity;
    async function holdLaterVersion(onRead: () => void) {
      const laterVersion = await publish(alice, { prior: latest, at: latest.identity.at + 1_000 });
      latest = laterVersion;
      await store.commit({ roots: [laterVersion.link], blobs: laterVersion.blobs });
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
      return service.fetch(request(`/${id}`, { method: "POST", body, duplex: "half" } as RequestInit));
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

  it("throws when reading that version fails, or fails a pickup with what the read threw, and answers the same request once it is read", async () => {
    const { service, actor, holdLaterVersion, postHoldingLaterVersion, root } = await serviceHoldingLaterVersion();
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
    const mailbox = openedMailboxOf(await mailboxAcknowledgementIn(opened));
    const caller = await pickupCallerAt(service, mailbox);
    const pickup = { request: await pickupRequest(actor, mailbox) };
    await holdLaterVersion(failingRead);
    await expect(caller.call(pickUpCall, pickup)).rejects.toThrow("the read failed");
    expect(await caller.call(pickUpCall, pickup)).toEqual({ ciphertexts: [] });
  });
});

describe("a mailbox service's offer of mailboxes", () => {
  it("opens a mailbox under the account of whoever signs a request for one, and answers 201 with its signature over an acknowledgement", async () => {
    const clock = { now: 5_000 };
    const { service } = await memoryService({ start: 5_000, clock });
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
    expect(request.data).toEqual({ offer: new LinkValue(mailbox.offer.link), key: keyOf(0x11) });
    expect((await readObject(bundle, request.data.offer.link, mailboxOfferSchema)).data).toEqual(mailbox.offer.data);
  });

  it("opens a mailbox for an agent that an identity of the root lists, under the account its wallet opened", async () => {
    const { service } = await memoryService();
    await openAccount(service, await actorOf(wallet));
    const agent = actorSigningBy(device, await publish(wallet, { agents: [device.key] }));
    const { file } = await mailboxRequest(agent, (await rootOf(service)).mailbox.offer);
    expect((await postMailboxRequest(service, file)).status).toBe(201);
  });

  it("opens a mailbox of its own for each key that one account asks for one", async () => {
    const { service } = await memoryService();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const [first, second] = [await openMailbox(service, actor, keyOf(1)), await openMailbox(service, actor, keyOf(2))];
    expect(new Set([first.sendId, first.pickupId, second.sendId, second.pickupId]).size).toBe(4);
  });

  it("answers the same request again with 200 and the acknowledgement it signed for it, and signs no other", async () => {
    const { service, store } = await memoryService();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const { file } = await mailboxRequest(actor, (await rootOf(service)).mailbox.offer);
    const first = new Uint8Array(await (await postMailboxRequest(service, file)).arrayBuffer());
    const recordsBefore = await recordedObjectsOf(store);
    const again = await postMailboxRequest(service, file);
    expect(again.status).toBe(200);
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(first);
    expect(await recordedObjectsOf(store)).toEqual(recordsBefore);
  });

  it("answers one request posted twice at once with 201 and 200, each with the acknowledgement of the mailbox it opened", async () => {
    const holder = taskHolder(AcknowledgeMailboxTask, "outcome");
    const { service } = await memoryService({ holder });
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

  it("answers one request posted again once its root signed a crisis, before the first acknowledgement is committed, with the acknowledgement of the mailbox the first opened, signed again as the crisis", async () => {
    const holder = taskHolder(AcknowledgeMailboxTask, "outcome");
    const { service, store, accounts, mailboxes } = await memoryService({ holder });
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const before = await rootOf(service);
    const { file } = await mailboxRequest(actor, before.mailbox.offer);
    holder.isHolding = true;
    const opener = postMailboxRequest(service, file);
    await vi.waitFor(() => expect(holder.pending).toHaveLength(1));
    const crisis = await publish(serviceSigner, { prior: before.signature.signedIdentity, isCrisis: true, at: 2_000 });
    await store.commit({ roots: [crisis.link], blobs: crisis.blobs });
    await memoryService({ store, accounts, mailboxes, start: 3_000 });
    const racer = postMailboxRequest(service, file);
    await vi.waitFor(() => expect(holder.pending).toHaveLength(2));
    holder.isHolding = false;
    holder.release();
    const openerAnswer = await opener;
    holder.release();
    const racerAnswer = await racer;
    expect([openerAnswer.status, racerAnswer.status]).toEqual([201, 200]);
    const [first, second] = await Promise.all([openerAnswer, racerAnswer].map(mailboxAcknowledgementIn));
    expect(second?.signature.object).toBe(first?.signature.object);
    const people = peopleIn(await readingOf(store));
    assert.exists(second);
    expect(second.signature.signedIdentity.link).toBe(crisis.link);
    expect(await people.honors(second.signature)).toBe(true);
  });

  it("answers 403 to a request by someone who has no account, and opens no mailbox", async () => {
    const { service, store } = await memoryService();
    const { file } = await mailboxRequest(await actorOf(alice), (await rootOf(service)).mailbox.offer);
    const response = await postMailboxRequest(service, file);
    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/has no account here/);
    expect(await recordedSignaturesOf(store)).toEqual([(await rootOf(service)).signature.link]);
  });

  it("answers 403 to a request by an agent that a later identity version of its root removed, though its identifier has an account", async () => {
    const { service } = await memoryService();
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

  it.each<[string, (service: MailboxService, actor: FixedActor) => Promise<Uint8Array<ArrayBuffer>>]>([
    [
      "for the offer of an account",
      async (service, actor) => (await mailboxRequest(actor, (await rootOf(service)).offer)).file,
    ],
    [
      "for another service's offer of mailboxes",
      async (_, actor) => {
        const { service: other } = await memoryService({ by: otherServiceSecretKey });
        return (await mailboxRequest(actor, (await rootOf(other)).mailbox.offer)).file;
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
    const { service, store } = await memoryService();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const recordsBefore = await recordedObjectsOf(store);
    const response = await postMailboxRequest(service, await body(service, actor));
    expect(response.status).toBe(400);
    expect(await response.text()).not.toBe("");
    expect(await recordedObjectsOf(store)).toEqual(recordsBefore);
  });

  it("keeps the mailboxes it opened on the terms of their offer once it offers other terms", async () => {
    const { service, store, accounts, mailboxes } = await memoryService();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const before = await rootOf(service);
    const mailbox = await openMailbox(service, actor);
    const offeredTerms = { ...terms, messageLimitBytes: 100 };
    const { service: again } = await memoryService({ store, accounts, mailboxes, offeredTerms, start: 9_000 });
    const after = await rootOf(again);
    expect(after.mailbox.offer.data.messageLimitBytes).toBe(100);
    expect(after.acceptId).toBe(before.acceptId);
    expect((await post(again, mailbox.sendId, ciphertextOf(1, 1_000))).status).toBe(204);
    expect(
      (await post(again, before.mailbox.acceptId, (await mailboxRequest(actor, before.mailbox.offer)).file)).status,
    ).toBe(410);
  });

  it("opens a mailbox on the terms of the offer that the latest Service lists, though another start on its store signed it", async () => {
    const { service, ...shared } = await memoryService();
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const { service: newer } = await memoryService({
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
    const { service, ...shared } = await memoryService({ start: 5_000 });
    const actor = await actorOf(alice);
    await openAccount(service, actor);
    const { file } = await mailboxRequest(actor, (await rootOf(service)).mailbox.offer);
    const first = new Uint8Array(await (await postMailboxRequest(service, file)).arrayBuffer());
    const offeredTerms = { ...terms, messageLimitBytes: 100 };
    const { service: behind } = await memoryService({ ...shared, offeredTerms, start: 1_000 });
    const again = await postMailboxRequest(behind, file);
    expect(again.status).toBe(200);
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(first);
    const mailbox = await openMailbox(behind, actor, keyOf(0x22));
    expect((await post(behind, mailbox.sendId, ciphertextOf(1, 1_000))).status).toBe(204);
    const own = encodeObject(mailboxOfferSchema, { identity: new LinkValue(serviceRoot.link), ...offeredTerms });
    expect((await post(behind, own.link, (await mailboxRequest(actor, own)).file)).status).toBe(410);
  });
});

describe("a mailbox that a service opened", () => {
  async function serviceWithMailbox(options: Parameters<typeof memoryService>[0] = {}) {
    const run = await memoryService(options);
    const actor = await actorOf(alice);
    await openAccount(run.service, actor);
    return { ...run, actor, mailbox: await openMailbox(run.service, actor) };
  }

  it("keeps a ciphertext posted to its send id, answering 204, which waits until a receipt for it comes", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    const [first, second] = [ciphertextOf(1), ciphertextOf(2)];
    for (const ciphertext of [first, second])
      expect((await post(service, mailbox.sendId, ciphertext)).status).toBe(204);
    expect(await queueAt(service, mailbox, actor)).toEqual([first, second]);
    expect(await queueAt(service, mailbox, actor, [first])).toEqual([second]);
    expect(await queueAt(service, mailbox, actor)).toEqual([second]);
    expect(await queueAt(service, mailbox, actor, [second])).toEqual([]);
  });

  it("keeps a ciphertext whose body comes in while the service answers GET /, its store and its mailboxes in one SQLite file", async () => {
    const parts = sqliteParts(await makeTemporaryPath());
    onTestFinished(parts.close);
    const { service, actor, mailbox } = await serviceWithMailbox(parts);
    const [pulled, released] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          pulled.resolve();
          await released.promise;
          controller.enqueue(ciphertextOf(1));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const posted = service.fetch(
      request(`/${mailbox.sendId}`, { method: "POST", body, duplex: "half" } as RequestInit),
    );
    await pulled.promise;
    const answered = getRoot(service);
    released.resolve();
    expect((await answered).status).toBe(200);
    expect((await posted).status).toBe(204);
    expect(await queueAt(service, mailbox, actor)).toEqual([ciphertextOf(1)]);
  });

  it("keeps a ciphertext that arrives twice once, and takes it again when what waits is at its quota", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const ciphertext of [...ciphertextsFillingQuota, ...ciphertextsFillingQuota])
      expect((await post(service, mailbox.sendId, ciphertext)).status).toBe(204);
    expect(await queueAt(service, mailbox, actor)).toEqual(ciphertextsFillingQuota);
  });

  it("answers 413 to a ciphertext over the size its offer names, and keeps nothing of it", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    expect((await post(service, mailbox.sendId, ciphertextOf(1, terms.messageLimitBytes))).status).toBe(204);
    expect((await post(service, mailbox.sendId, ciphertextOf(2, terms.messageLimitBytes + 1))).status).toBe(413);
    expect(await queueAt(service, mailbox, actor)).toEqual([ciphertextOf(1, terms.messageLimitBytes)]);
  });

  it("answers 429 once what waits would come to more than its quota, and takes ciphertexts again once receipts for some come", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const ciphertext of ciphertextsFillingQuota)
      expect((await post(service, mailbox.sendId, ciphertext)).status).toBe(204);
    const over = await post(service, mailbox.sendId, ciphertextOf(5));
    expect(over.status).toBe(429);
    expect(await over.text()).toMatch(/holds at most 4096 bytes/);
    await queueAt(service, mailbox, actor, ciphertextsFillingQuota.slice(0, 1));
    expect((await post(service, mailbox.sendId, ciphertextOf(5))).status).toBe(204);
  });

  it("lets what waited longer than the retention its offer names wait no more", async () => {
    const clock = { now: 1_000 };
    const { service, actor, mailbox } = await serviceWithMailbox({ clock });
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    clock.now += terms.retentionMilliseconds;
    expect(await queueAt(service, mailbox, actor)).toEqual([ciphertextOf(1)]);
    clock.now += 1;
    expect(await queueAt(service, mailbox, actor)).toEqual([]);
  });

  it("does not count what waited longer than the retention its offer names toward its quota", async () => {
    const clock = { now: 1_000 };
    const { service, actor, mailbox } = await serviceWithMailbox({ clock });
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const ciphertext of ciphertextsFillingQuota)
      expect((await post(service, mailbox.sendId, ciphertext)).status).toBe(204);
    clock.now += terms.retentionMilliseconds;
    expect((await post(service, mailbox.sendId, ciphertextOf(5))).status).toBe(429);
    clock.now += 1;
    expect((await post(service, mailbox.sendId, ciphertextOf(5))).status).toBe(204);
    expect(await queueAt(service, mailbox, actor)).toEqual([ciphertextOf(5)]);
  });

  it("answers a pickup with 100 ciphertexts at most, the earliest first", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox({
      offeredTerms: { ...terms, messageLimitBytes: 2, quotaBytes: 2 * 101 },
    });
    const ciphertexts = Array.from({ length: 101 }, (_, n) => new Uint8Array([n >> 8, n & 0xff]));
    for (const ciphertext of ciphertexts) expect((await post(service, mailbox.sendId, ciphertext)).status).toBe(204);
    const first = await queueAt(service, mailbox, actor);
    expect(first).toEqual(ciphertexts.slice(0, 100));
    expect(await queueAt(service, mailbox, actor, ciphertexts.slice(0, 100))).toEqual(ciphertexts.slice(100));
  });

  it("answers a pickup with ciphertexts that come to 1 MiB at most, but with the earliest alone when it is larger", async () => {
    const KiB = 1024;
    const { service, actor, mailbox } = await serviceWithMailbox({
      offeredTerms: { ...terms, messageLimitBytes: 1_536 * KiB, quotaBytes: 4_096 * KiB },
    });
    const [a, b, c, d] = [
      ciphertextOf(1, 600 * KiB),
      ciphertextOf(2, 300 * KiB),
      ciphertextOf(3, 200 * KiB),
      ciphertextOf(4, 1_536 * KiB),
    ];
    for (const ciphertext of [a, b, c, d]) expect((await post(service, mailbox.sendId, ciphertext)).status).toBe(204);
    // why: compared by link, since a difference between bytes this large takes long to print.
    const linksAt = async (receipts: readonly Uint8Array[]) =>
      (await queueAt(service, mailbox, actor, receipts)).map((ciphertext) => linkOf(ciphertext));
    expect(await linksAt([])).toEqual([linkOf(a), linkOf(b)]);
    expect(await linksAt([a, b])).toEqual([linkOf(c)]);
    expect(await linksAt([c])).toEqual([linkOf(d)]);
  });

  it("answers a pickup by an agent that an identity version of the root lists which it has not seen, by the identity version that the request carries", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    const listedAgent = actorSigningBy(
      phone,
      await publish(alice, { prior: actor.signedIdentity, agents: [phone.key], at: 2_000 }),
    );
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    expect(await queueAt(service, mailbox, listedAgent)).toEqual([ciphertextOf(1)]);
  });

  it("refuses a pickup, and a receipt, signed for another identifier, and drops nothing", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    const other = await actorOf(bob);
    await openAccount(service, other);
    const caller = await pickupCallerAt(service, mailbox);
    await expect(caller.call(pickUpCall, { request: await pickupRequest(other, mailbox) })).rejects.toThrow(
      /another identifier/,
    );
    await expect(caller.call(dropCall, { receipt: await receipt(other, mailbox, ciphertextOf(1)) })).rejects.toThrow(
      /another identifier/,
    );
    expect(await queueAt(service, mailbox, actor)).toEqual([ciphertextOf(1)]);
  });

  it("refuses a pickup by an agent on a channel that it picked up on before, once it has seen a later identity version of the root take the agent out", async () => {
    const { service } = await memoryService();
    const removedAgent = actorSigningBy(device, await publish(wallet, { agents: [device.key], at: 1_000 }));
    await openAccount(service, removedAgent);
    const mailbox = await openMailbox(service, removedAgent);
    const caller = await pickupCallerAt(service, mailbox);
    const request = await pickupRequest(removedAgent, mailbox);
    expect(await caller.call(pickUpCall, { request })).toEqual({ ciphertexts: [] });
    const listedAgent = actorSigningBy(
      phone,
      await publish(wallet, { prior: removedAgent.signedIdentity, agents: [phone.key], at: 2_000 }),
    );
    expect(await acceptAccount(service, listedAgent)).toBe(200);
    await expect(caller.call(pickUpCall, { request })).rejects.toThrow(/is not honored/);
    expect(await queueAt(service, mailbox, listedAgent)).toEqual([]);
  });

  it("refuses, as not honored, a pickup naming another mailbox that a removed agent signs", async () => {
    const { service } = await memoryService();
    const removedAgent = actorSigningBy(device, await publish(wallet, { agents: [device.key], at: 1_000 }));
    await openAccount(service, removedAgent);
    const mailbox = await openMailbox(service, removedAgent);
    const other = await openMailbox(service, removedAgent, keyOf(0x22));
    const listedAgent = actorSigningBy(
      phone,
      await publish(wallet, { prior: removedAgent.signedIdentity, agents: [phone.key], at: 2_000 }),
    );
    expect(await acceptAccount(service, listedAgent)).toBe(200);
    const caller = await pickupCallerAt(service, mailbox);
    await expect(caller.call(pickUpCall, { request: await pickupRequest(removedAgent, other) })).rejects.toThrow(
      /is not honored/,
    );
  });

  it.each<
    [string, (actor: FixedActor, mailbox: OpenedMailbox, other: OpenedMailbox) => Promise<Uint8Array<ArrayBuffer>>]
  >([
    ["that names another mailbox", (actor, _, other) => pickupRequest(actor, other)],
    [
      "that names the mailbox by its acknowledgement",
      (actor, mailbox) => pickupRequest(actor, { request: new LinkValue(mailbox.link) }),
    ],
    ["whose signature is over a receipt", (actor, mailbox) => receipt(actor, mailbox, ciphertextOf(1))],
    [
      "whose signature is over what it does not hold",
      async (actor, mailbox) => {
        const signature = await actor.sign({ link: mailbox.link });
        return encodeBundle(signature.link, signature.blobs);
      },
    ],
    ["that is not a bundle", async () => new TextEncoder().encode("hello")],
  ])("refuses a pickup %s, and answers the pickup after it on the same channel", async (_, request) => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    const other = await openMailbox(service, actor, keyOf(0x22));
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    const caller = await pickupCallerAt(service, mailbox);
    await expect(caller.call(pickUpCall, { request: await request(actor, mailbox, other) })).rejects.toThrow();
    expect(await caller.call(pickUpCall, { request: await pickupRequest(actor, mailbox) })).toEqual({
      ciphertexts: [ciphertextOf(1)],
    });
  });

  it.each<
    [string, (actor: FixedActor, mailbox: OpenedMailbox, other: OpenedMailbox) => Promise<Uint8Array<ArrayBuffer>>]
  >([
    ["that names another mailbox", (actor, _, other) => receipt(actor, other, ciphertextOf(1))],
    ["whose signature is over a pickup request", (actor, mailbox) => pickupRequest(actor, mailbox)],
  ])("refuses a receipt %s, and drops nothing at either mailbox", async (_, givenReceipt) => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    const other = await openMailbox(service, actor, keyOf(0x22));
    for (const { sendId } of [mailbox, other]) expect((await post(service, sendId, ciphertextOf(1))).status).toBe(204);
    const caller = await pickupCallerAt(service, mailbox);
    await expect(caller.call(dropCall, { receipt: await givenReceipt(actor, mailbox, other) })).rejects.toThrow();
    for (const each of [mailbox, other]) expect(await queueAt(service, each, actor)).toEqual([ciphertextOf(1)]);
  });

  it("calls a channel opened at its pickup id followed by /arrivals once as it opens, and once as each ciphertext arrives after the call before was replied to", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    const calls = await arrivalCallsAt(service, mailbox);
    for (const fill of [2, 3]) {
      await calls.waitForReplies(fill - 1);
      expect((await post(service, mailbox.sendId, ciphertextOf(fill))).status).toBe(204);
    }
    await calls.waitForReplies(3);
    expect(await calls.countOnceClosed()).toBe(3);
  });

  it("calls a channel of its arrivals as a ciphertext that waits arrives again, and keeps it once", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    const calls = await arrivalCallsAt(service, mailbox);
    for (const replyCount of [1, 2]) {
      await calls.waitForReplies(replyCount);
      expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    }
    await calls.waitForReplies(3);
    expect(await calls.countOnceClosed()).toBe(3);
    expect(await queueAt(service, mailbox, actor)).toEqual([ciphertextOf(1)]);
  });

  it("calls a channel of its arrivals for no ciphertext that it does not keep", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const calls = await arrivalCallsAt(service, mailbox);
    await calls.waitForReplies(1);
    expect((await post(service, mailbox.sendId, ciphertextOf(1, terms.messageLimitBytes + 1))).status).toBe(413);
    const ciphertextsFillingQuota = [1, 2, 3, 4].map((fill) => ciphertextOf(fill, terms.quotaBytes / 4));
    for (const [index, ciphertext] of ciphertextsFillingQuota.entries()) {
      expect((await post(service, mailbox.sendId, ciphertext)).status).toBe(204);
      await calls.waitForReplies(index + 2);
    }
    expect((await post(service, mailbox.sendId, ciphertextOf(5))).status).toBe(429);
    expect(await calls.countOnceClosed()).toBe(1 + ciphertextsFillingQuota.length);
  });

  it("calls each channel of its arrivals that is open, and none of the arrivals of another mailbox", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    const other = await openMailbox(service, actor, keyOf(0x22));
    const [first, second] = [await arrivalCallsAt(service, mailbox), await arrivalCallsAt(service, mailbox)];
    const callsOfOther = await arrivalCallsAt(service, other);
    for (const calls of [first, second, callsOfOther]) await calls.waitForReplies(1);
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    for (const calls of [first, second]) {
      await calls.waitForReplies(2);
      expect(await calls.countOnceClosed()).toBe(2);
    }
    expect(await callsOfOther.countOnceClosed()).toBe(1);
  });

  it("calls a channel of its arrivals no more while a call on it waits for its reply, and takes ciphertexts and calls the others meanwhile", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const reply = Promise.withResolvers<Record<string, never>>();
    const waiting = await arrivalCallsAt(service, mailbox, () => reply.promise);
    const others = await arrivalCallsAt(service, mailbox);
    for (const fill of [1, 2]) {
      await others.waitForReplies(fill);
      expect((await post(service, mailbox.sendId, ciphertextOf(fill))).status).toBe(204);
    }
    await others.waitForReplies(3);
    const countOfWaiting = waiting.countOnceClosed();
    reply.resolve({});
    expect(await countOfWaiting).toBe(1);
    expect(await others.countOnceClosed()).toBe(3);
  });

  it("calls a channel of its arrivals once for the ciphertexts that arrived while a call on it waited, once that is replied to", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const reply = Promise.withResolvers<Record<string, never>>();
    const calls = await arrivalCallsAt(service, mailbox, () => reply.promise);
    for (const fill of [1, 2]) expect((await post(service, mailbox.sendId, ciphertextOf(fill))).status).toBe(204);
    reply.resolve({});
    await calls.waitForReplies(2);
    expect(await calls.countOnceClosed()).toBe(2);
  });

  it("calls a channel of its arrivals again, once it was given a reply that refused the call before", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const calls = await arrivalCallsAt(service, mailbox, async () => {
      throw new Error("the page takes no call");
    });
    for (const fill of [1, 2]) {
      await calls.waitForReplies(fill);
      expect((await post(service, mailbox.sendId, ciphertextOf(fill))).status).toBe(204);
    }
    await calls.waitForReplies(3);
    expect(await calls.countOnceClosed()).toBe(3);
  });

  it("keeps a ciphertext once a channel of its arrivals closed, and calls the one that is still open", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    const [closed, open] = [await arrivalCallsAt(service, mailbox), await arrivalCallsAt(service, mailbox)];
    closed.close();
    await open.waitForReplies(1);
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    await open.waitForReplies(2);
    expect(await open.countOnceClosed()).toBe(2);
    expect(await queueAt(service, mailbox, actor)).toEqual([ciphertextOf(1)]);
  });

  it("serves a channel of its arrivals until that closes, as it waits for a ciphertext to arrive", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const calls = await arrivalCallsAt(service, mailbox);
    await calls.waitForReplies(1);
    calls.close();
    await expect(calls.isDoneServing).resolves.toBeUndefined();
  });

  it("serves a channel of its arrivals until that closes, as a call on it waits for its reply after a ciphertext arrived", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    const calls = await arrivalCallsAt(service, mailbox, () => new Promise(() => {}));
    expect((await post(service, mailbox.sendId, ciphertextOf(1))).status).toBe(204);
    calls.close();
    await expect(calls.isDoneServing).resolves.toBeUndefined();
  });

  it("serves no channel at a send id, nor at an id it did not make up, nor at either followed by /arrivals", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    for (const id of [mailbox.sendId, "0".repeat(32), ""])
      for (const suffix of ["", ARRIVALS_SUFFIX])
        expect(await service.channelServiceAt(`/${id}${suffix}`)).toBeUndefined();
  });

  it("serves no channel at a pickup id followed by a path other than /arrivals", async () => {
    const { service, mailbox } = await serviceWithMailbox();
    for (const suffix of ["/", "/pickups", `${ARRIVALS_SUFFIX}/`, `${ARRIVALS_SUFFIX}${ARRIVALS_SUFFIX}`])
      expect(await service.channelServiceAt(`/${mailbox.pickupId}${suffix}`)).toBeUndefined();
  });

  it("answers 404 to a post at a pickup id", async () => {
    const { service, actor, mailbox } = await serviceWithMailbox();
    expect((await post(service, mailbox.pickupId, await pickupRequest(actor, mailbox))).status).toBe(404);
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
