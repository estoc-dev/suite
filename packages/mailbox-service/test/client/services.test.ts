import { decodeBundle } from "@estoc/bundle";
import type { Signer } from "@estoc/identity";
import { encodeObject, LinkValue, readObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { ReceiveBundleTask } from "@estoc/store";
import { assert, describe, expect, it } from "vitest";
import { accountOfferSchema, mailboxOfferSchema, serviceSchema } from "../../src/index.ts";
import {
  actorOf,
  keys,
  memoryService,
  publish,
  serviceActor,
  serviceIdentity,
  serviceRoot,
  serviceSigner,
  signatures,
  signedAtOrigins,
  startServer,
  startService,
  tasksAt,
  terms,
} from "../fixtures.ts";
import {
  accountAt,
  alice,
  client,
  inboundRowsOf,
  keyOf,
  mallory,
  offer,
  openMailbox,
  receiveAtMailbox,
  removeAgent,
  signedService,
  withAccount,
} from "./fixtures.ts";

describe("a service reached at its origin", () => {
  it("is the identity that signed the Service there, which the store keeps as come in from that origin", async () => {
    const { origin } = await startService({ start: 2_000 });
    const { store, services } = client();
    const service = await services.fetch(origin);
    expect(service).toMatchObject({ origin, at: 2_000 });
    expect(service.signedIdentity.identity).toEqual(serviceIdentity(2_000));
    expect(service.accountOffers.map((accountOffer) => accountOffer.service)).toEqual([service.signedIdentity]);
    expect(service.accountOffers.map(({ link }) => link)).toEqual([offer.link]);
    expect(await inboundRowsOf(store)).toEqual([[service.link, origin]]);
    expect((await signatures.read(service.link, store)).signedIdentity.identity.link).toBe(serviceIdentity(2_000).link);
  });

  it.each([
    ["a url with a path", "https://mail.example/inbox"],
    ["plain http to another machine", "http://mail.example"],
    ["not a url", "mail.example"],
  ])("refuses %s as the origin", async (_, origin) => {
    const { services } = client();
    await expect(services.fetch(origin)).rejects.toThrow();
  });

  it("refuses a Service that names another origin, which the store keeps as come in from the origin that gave it", async () => {
    const { service } = await memoryService({ origin: "https://mail.example" });
    const { origin } = await startServer((request) => service.fetch(request));
    const { store, services } = client();
    await expect(services.fetch(origin)).rejects.toThrow(`the Service at ${origin} names https://mail.example`);
    const [[link, via] = []] = await inboundRowsOf(store);
    assert.exists(link);
    expect(via).toBe(origin);
    const { signedIdentity } = await signatures.read(link, store);
    expect(await services.latestOf(signedIdentity)).toMatchObject({ origin: "https://mail.example", link });
  });

  it("refuses a Service by an agent that an identity version of the service, which the store holds, takes out, and keeps it as come in from there", async () => {
    const { store, services } = client();
    const removedActor = await removeAgent(store);
    const { origin } = await startServer(
      async (_, origin) => new Response(await signedService(origin, [offer], removedActor)),
    );
    await expect(services.fetch(origin)).rejects.toThrow(/is not honored/);
    expect((await inboundRowsOf(store)).map(([, via]) => via)).toEqual([origin]);
    expect(await services.latestOf(removedActor.signedIdentity)).toBeUndefined();
  });

  it("takes what a service signs by its root while the store holds a later identity version that lists the root, which the service has not seen", async () => {
    const { origin } = await startService({ start: 1_000 });
    const { store, services } = client();
    const { signedIdentity: later } = await serviceActor(2_000);
    await store.commit({ roots: [later.link], blobs: later.blobs });
    const account = await (await accountAt(services, origin)).accept(await actorOf(alice));
    expect(account.service.identity.link).toBe(serviceIdentity(1_000).link);
  });

  it("refuses an account offer that names another identifier than that of the identity that signed the Service", async () => {
    const { origin } = await startServer(
      async (_, origin) => new Response(await signedService(origin, [offer], await actorOf(mallory))),
    );
    const { services } = client();
    await expect(services.fetch(origin)).rejects.toThrow(/lists an offer that names another identifier/);
  });

  it("refuses a mailbox offer that names another identifier, though the Service lists one of its own before it", async () => {
    const mailboxOfferOf = (root: Signer) =>
      encodeObject(mailboxOfferSchema, { identity: new LinkValue(keys.encode(root.key).link), ...terms });
    const offers = [mailboxOfferOf(mallory), mailboxOfferOf(serviceSigner)];
    const { origin } = await startServer(
      async (_, origin) => new Response(await signedService(origin, offers, await actorOf(mallory))),
    );
    const { services } = client();
    await expect(services.fetch(origin)).rejects.toThrow(/lists an offer that names another identifier/);
  });

  it("passes over an offer of a schema it does not read", async () => {
    const other = schema("Other offer", { identity: link() });
    const unread = encodeObject(other, { identity: new LinkValue(serviceRoot.link) });
    const actor = await actorOf(serviceSigner);
    const { origin } = await startServer(
      async (_, origin) => new Response(await signedService(origin, [unread, offer], actor)),
    );
    const { services } = client();
    expect((await services.fetch(origin)).accountOffers.map(({ link }) => link)).toEqual([offer.link]);
  });
});

describe("a service found by its identifier", () => {
  it("is the Service with the latest at that the store holds, whichever came first, read without reaching the service", async () => {
    const first = await startService({ start: 1_000 });
    const movedService = await startService({ start: 5_000 });
    const { services } = client();
    await services.fetch(movedService.origin);
    const { signedIdentity } = await services.fetch(first.origin);
    await Promise.all([first.close(), movedService.close()]);
    expect(await services.latestOf(signedIdentity)).toMatchObject({ origin: movedService.origin, at: 5_000 });
  });

  it("is refused while the latest Service that the store holds names plain http to another machine, and the one before it is not taken in its place", async () => {
    const actor = await actorOf(serviceSigner);
    const first = await startServer(async (_, origin) => new Response(await signedService(origin, [offer], actor, 1)));
    const movedService = await startServer(
      async () => new Response(await signedService("http://mail.example", [offer], actor, 2)),
    );
    const { services } = client();
    const { signedIdentity } = await services.fetch(first.origin);
    await expect(services.fetch(movedService.origin)).rejects.toThrow(/not at http:\/\/mail\.example/);
    await expect(services.latestOf(signedIdentity)).rejects.toThrow(/not at http:\/\/mail\.example/);
    await expect(services.accountOffer(offer.link)).rejects.toThrow(/not at http:\/\/mail\.example/);
  });

  it("gives the offer of an account that the latest Service lists, taken at its origin", async () => {
    const first = await startService();
    const { services } = client();
    const { signedIdentity } = await services.fetch(first.origin);
    const movedService = await startService({ store: first.store, clock: { now: 5_000 } });
    await services.fetch(movedService.origin);
    await first.close();
    const account = (await services.latestOf(signedIdentity))?.accountOffers[0];
    assert.exists(account);
    expect((await account.accept(await actorOf(alice))).at).toBe(5_000);
  });

  it("is, of two Services at the same at, the one whose signature has the greater link, whichever the store took first", async () => {
    const { origin } = await startService();
    const [first, second] = [client(), client()];
    const { link, signedIdentity } = await first.services.fetch(origin);
    await second.services.fetch(origin);
    const { data } = await readObject(first.store, (await signatures.read(link, first.store)).object, serviceSchema);
    const origins = ["https://one.example", "https://two.example"];
    const [greater, lesser] = await signedAtOrigins({ ...data, at: 9_000 }, origins);
    assert.exists(greater);
    assert.exists(lesser);
    for (const { object, signature } of [greater, lesser])
      await first.store.commit({ roots: [signature.link], blobs: [...signature.blobs, object.bytes] });
    for (const { object, signature } of [lesser, greater])
      await second.store.commit({ roots: [signature.link], blobs: [...signature.blobs, object.bytes] });
    for (const { services } of [first, second]) {
      expect(await services.latestOf(signedIdentity)).toMatchObject({
        origin: greater.object.data.origin,
        link: greater.signature.link,
      });
    }
  });

  it("is read from a Service that came in at a mailbox as from one fetched", async () => {
    const actor = await serviceActor(1_000);
    const bundle = decodeBundle(await signedService("https://mail.example", [offer], actor));
    const { store, services } = client();
    await receiveAtMailbox(store, bundle);
    const service = await services.latestOf(actor.signedIdentity);
    expect(service).toMatchObject({ origin: "https://mail.example", link: bundle.link });
    expect(service?.accountOffers.map(({ link }) => link)).toEqual([offer.link]);
  });

  it("is of the Services by keys that the current identity version lists, however late one by a key taken out is", async () => {
    const { origin } = await startService();
    const { store, services } = client();
    const { link, signedIdentity } = await services.fetch(origin);
    const removedActor = await removeAgent(store);
    await receiveAtMailbox(store, decodeBundle(await signedService(origin, [], removedActor, 9_000)));
    expect((await services.latestOf(signedIdentity))?.link).toBe(link);
  });

  it("is undefined once the store holds a crisis that follows the identity version that signed each Service", async () => {
    const { origin } = await startService();
    const { store, services } = client();
    const { signedIdentity } = await services.fetch(origin);
    const later = await publish(serviceSigner, {
      prior: signedIdentity,
      isCrisis: true,
      at: signedIdentity.identity.at + 1,
    });
    await store.commit({ roots: [later.link], blobs: later.blobs });
    expect(await services.latestOf(signedIdentity)).toBeUndefined();
  });

  it("is undefined for someone of whom the store holds no Service", async () => {
    const { origin } = await startService();
    const { services } = client();
    const { signedIdentity } = await actorOf(serviceSigner);
    expect(await services.latestOf(signedIdentity)).toBeUndefined();
    await services.fetch(origin);
    expect(await services.latestOf((await actorOf(alice)).signedIdentity)).toBeUndefined();
  });
});

describe("an offer found by its link", () => {
  it("is the offer of an account that the latest Service of the identity it names makes, taken at its origin", async () => {
    const first = await startService();
    const { services } = client();
    await services.fetch(first.origin);
    const movedService = await startService({ store: first.store, clock: { now: 5_000 } });
    await services.fetch(movedService.origin);
    await first.close();
    const account = await services.accountOffer(offer.link);
    expect((await account.accept(await actorOf(alice))).at).toBe(5_000);
  });

  it("is the offer of mailboxes that the latest Service of the identity it names makes", async () => {
    const { origin } = await startService();
    const { services } = client();
    const {
      mailboxOffers: [mailbox],
    } = await services.fetch(origin);
    assert.exists(mailbox);
    expect(await services.mailboxOffer(mailbox.link)).toMatchObject({ link: mailbox.link, terms });
  });

  it("is each offer of mailboxes that the latest Service of the identity it names lists, which opens a mailbox on its own terms", async () => {
    const actor = await actorOf(alice);
    const { run, store, services } = await withAccount(actor);
    const identity = new LinkValue(serviceRoot.link);
    const listedTerms = [terms, { ...terms, messageLimitBytes: 2048 }];
    const mailboxOffers = listedTerms.map((each) => encodeObject(mailboxOfferSchema, { identity, ...each }));
    const service = await signedService(run.origin, [offer, ...mailboxOffers], await serviceActor(1_000), 5_000);
    await tasksAt(run.store).run(new ReceiveBundleTask(decodeBundle(service)));
    const fetched = await services.fetch(run.origin);
    expect(fetched.mailboxOffers.map(({ link }) => link)).toEqual(mailboxOffers.map(({ link }) => link));

    for (const [position, listedOffer] of mailboxOffers.entries()) {
      const mailboxOffer = await services.mailboxOffer(listedOffer.link);
      expect(mailboxOffer.terms).toEqual(listedTerms[position]);
      const { transport } = await openMailbox(store, mailboxOffer, actor, keyOf(position));
      const sendId = new URL(transport.data.url).pathname.slice(1);
      expect((await run.mailboxes.mailboxNamed(sendId))?.terms).toEqual(listedTerms[position]);
    }
  });

  it("is not found once the latest Service of the identity it names offers another in its place", async () => {
    const first = await startService();
    const { services } = client();
    const {
      mailboxOffers: [former],
    } = await services.fetch(first.origin);
    assert.exists(former);
    const laterTerms = { ...terms, messageLimitBytes: 2048 };
    const later = await startService({ store: first.store, clock: { now: 5_000 }, offeredTerms: laterTerms });
    const {
      mailboxOffers: [latter],
    } = await services.fetch(later.origin);
    assert.exists(latter);
    await expect(services.mailboxOffer(former.link)).rejects.toThrow(`does not offer ${former.link}`);
    expect((await services.mailboxOffer(latter.link)).terms).toEqual(laterTerms);
  });

  it("is not found while the store holds no Service of the identity it names", async () => {
    const { store, services } = client();
    await store.commit({
      roots: [offer.link],
      blobs: [offer.bytes, ...accountOfferSchema.blobs, ...serviceRoot.blobs],
    });
    await expect(services.accountOffer(offer.link)).rejects.toThrow(`no Service of ${serviceRoot.link}`);
  });
});
