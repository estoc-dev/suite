import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { recordedStatements } from "@estoc/collection";
import { ed25519 } from "@estoc/identity";
import { httpTransport as http } from "@estoc/mailbox/http";
import { encodeObject, type Link, LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { hex } from "@scure/base";
import { assert, describe, expect, it } from "vitest";
import {
  accountOfferSchema,
  acknowledgementSchema,
  acknowledgements,
  mailboxAcknowledgementSchema,
  openedMailboxSchema,
} from "../../src/index.ts";
import type { MailboxService } from "../../src/server.ts";
import {
  actorOf,
  actorSigningBy,
  dataOf,
  type FixedActor,
  keys,
  publish,
  serviceIdentity,
  serviceRoot,
  serviceSigner,
  signatures,
  signer,
  startServer,
  startService,
  terms,
} from "../fixtures.ts";
import {
  accountAt,
  agentOf,
  alice,
  bob,
  client,
  inboundRowsOf,
  keyOf,
  laptop,
  mallory,
  offer,
  phone,
  signedService,
  wallet,
  withAccount,
} from "./fixtures.ts";

async function acknowledgementBy(by: FixedActor, request: Request) {
  const acceptance = decodeBundle(new Uint8Array(await request.arrayBuffer()));
  const acknowledgement = encodeObject(acknowledgementSchema, { acceptance: new LinkValue(acceptance.link), at: 1 });
  const signature = await by.sign(acknowledgement);
  const blobs = [
    acknowledgement.bytes,
    ...acknowledgementSchema.blobs,
    acceptance.root,
    ...acceptance.blobs(),
    offer.bytes,
    ...accountOfferSchema.blobs,
    ...serviceRoot.blobs,
  ];
  return new Response(encodeBundle(signature.link, [...signature.blobs, ...blobs]), { status: 201 });
}

function listingRoots<Given extends readonly unknown[]>(answer: (...given: Given) => Promise<Response>) {
  const roots: Link<unknown>[] = [];
  return {
    roots,
    answer: async (...given: Given) => {
      const response = await answer(...given);
      roots.push(decodeBundle(new Uint8Array(await response.clone().arrayBuffer())).link);
      return response;
    },
  };
}

const rowsFrom = (origin: string, links: readonly Link<unknown>[]) => [...links].sort().map((link) => [link, origin]);

describe("an account offer", () => {
  it("accepted by an identity opens its account, and the store keeps the service's signature over the acknowledgement", async () => {
    const clock = { now: 7_000 };
    const { origin } = await startService({ start: 7_000, clock });
    const { queryable, services } = client();
    const service = await services.fetch(origin);
    const [accountOffer] = service.accountOffers;
    assert.exists(accountOffer);
    const actor = await actorOf(alice);
    clock.now = 8_000;
    const account = await accountOffer.accept(actor);
    expect(account).toEqual({
      signedIdentity: actor.signedIdentity,
      service: service.signedIdentity,
      at: 8_000,
      link: account.link,
    });
    expect(await inboundRowsOf(queryable)).toEqual([service.link, account.link].sort().map((link) => [link, origin]));
    const acknowledgement = await signatures.read(account.link, queryable.store);
    expect(acknowledgement.signedIdentity.identity.link).toBe(serviceIdentity(7_000).link);
    const { acceptance } = (await readObject(queryable.store, acknowledgement.object, acknowledgementSchema)).data;
    const acceptanceSignature = await signatures.read(acceptance.link, queryable.store);
    expect(acceptanceSignature.object).toBe(offer.link);
    expect(acceptanceSignature.signedIdentity.link).toBe(account.signedIdentity.link);
  });

  it("accepted by an identity gives its store the acknowledgement without a row in the index of acknowledgements", async () => {
    const { origin } = await startService();
    const { queryable, services } = client();
    const account = await (await accountAt(services, origin)).accept(await actorOf(alice));
    expect((await signatures.read(account.link, queryable.store)).signedIdentity.link).toBe(account.service.link);
    expect(await dataOf(acknowledgements.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(
      [],
    );
  });

  it("accepted by an agent that an identity lists opens the account of whoever it signs for", async () => {
    const { origin } = await startService();
    const { services } = client();
    const actor = await agentOf(laptop, wallet);
    const account = await (await accountAt(services, origin)).accept(actor);
    expect(account.signedIdentity).toBe(actor.signedIdentity);
    expect(account.signedIdentity.identity.root.link).toBe(keys.encode(wallet.key).link);
  });

  it("accepted again from another device gets an acknowledgement of that device's acceptance, which its store keeps", async () => {
    const { origin } = await startService();
    const signedIdentity = await publish(wallet, { agents: [laptop.key, phone.key] });
    const first = await (await accountAt(client().services, origin)).accept(actorSigningBy(laptop, signedIdentity));
    const { queryable, services } = client();
    const again = await (await accountAt(services, origin)).accept(actorSigningBy(phone, signedIdentity));
    expect(again.link).not.toBe(first.link);
    expect(await inboundRowsOf(queryable)).toContainEqual([again.link, origin]);
    const acknowledgement = await readObject(
      queryable.store,
      (await signatures.read(again.link, queryable.store)).object,
      acknowledgementSchema,
    );
    const acceptance = await signatures.read(acknowledgement.data.acceptance.link, queryable.store);
    expect(acceptance.key.link).toBe(keys.encode(phone.key).link);
  });

  it("whose service refuses the acceptance throws what the service said, and writes nothing", async () => {
    const { origin } = await startService();
    const { queryable, services } = client();
    const service = await services.fetch(origin);
    const [accountOffer] = service.accountOffers;
    assert.exists(accountOffer);
    const itself = await actorOf(serviceSigner);
    await expect(accountOffer.accept(itself)).rejects.toThrow(/answered 400: a service opens no account for itself/);
    expect(await inboundRowsOf(queryable)).toEqual([[service.link, origin]]);
  });
});

describe("accepting an account offer", () => {
  it("refuses an acknowledgement signed for another identifier than the service's, which the store keeps as come in from there", async () => {
    const posts = listingRoots(async (_: MailboxService, request: Request) =>
      acknowledgementBy(await actorOf(mallory), request),
    );
    const { origin } = await startService({}, posts.answer);
    const { queryable, services } = client();
    const service = await services.fetch(origin);
    const [accountOffer] = service.accountOffers;
    assert.exists(accountOffer);
    await expect(accountOffer.accept(await actorOf(alice))).rejects.toThrow(/signed for another identifier/);
    expect(await inboundRowsOf(queryable)).toEqual(rowsFrom(origin, [service.link, ...posts.roots]));
  });

  it("refuses an acknowledgement by an agent that a later identity version of the service, which the store holds, does not list, and keeps it as come in from there", async () => {
    const [removedAgent, listedAgent] = [signer(ed25519, 7), signer(ed25519, 8)];
    const earlier = actorSigningBy(
      removedAgent,
      await publish(serviceSigner, { agents: [removedAgent.key], at: 1_000 }),
    );
    const later = actorSigningBy(
      listedAgent,
      await publish(serviceSigner, { prior: earlier.signedIdentity, agents: [listedAgent.key], at: 2_000 }),
    );
    const posts = listingRoots((request: Request) => acknowledgementBy(earlier, request));
    const { origin } = await startServer(async (request, origin) =>
      request.method === "POST" ? posts.answer(request) : new Response(await signedService(origin, [offer], later)),
    );
    const { queryable, services } = client();
    const service = await services.fetch(origin);
    const [accountOffer] = service.accountOffers;
    assert.exists(accountOffer);
    await expect(accountOffer.accept(await actorOf(alice))).rejects.toThrow(/is not honored/);
    expect(await inboundRowsOf(queryable)).toEqual(rowsFrom(origin, [service.link, ...posts.roots]));
  });

  it("refuses the service's acknowledgement of another acceptance than the one it sent, which the store keeps as come in from there", async () => {
    const bobs = await (await actorOf(bob)).sign(offer);
    const posts = listingRoots(async (service: MailboxService, request: Request) =>
      service.fetch(
        new Request(request.url, {
          method: "POST",
          body: encodeBundle(bobs.link, bobs.blobs),
        }),
      ),
    );
    const { origin } = await startService({}, posts.answer);
    const { queryable, services } = client();
    const service = await services.fetch(origin);
    const [accountOffer] = service.accountOffers;
    assert.exists(accountOffer);
    await expect(accountOffer.accept(await actorOf(alice))).rejects.toThrow(/not the one sent/);
    expect(await inboundRowsOf(queryable)).toEqual(rowsFrom(origin, [service.link, ...posts.roots]));
  });
});

describe("a service's offer of mailboxes", () => {
  it("opened writes its transport object to the store, with a record of an Opened mailbox of it", async () => {
    const actor = await actorOf(alice);
    const { queryable, offer } = await withAccount(actor);
    const transport = await offer.open(actor, keyOf(7));
    expect(await queryable.store.get(transport.link)).toEqual(transport.bytes);
    const openedMailboxes = [];
    for (const statement of await recordedStatements
      .boundTo(queryable.collectionOf(await queryable.store.snapshot()))
      .members()) {
      const openedMailbox = await readObjectNaming(queryable.store, statement, openedMailboxSchema);
      if (openedMailbox !== undefined) openedMailboxes.push(openedMailbox);
    }
    expect(openedMailboxes.map(({ data }) => data.transport.link)).toEqual([transport.link]);
  });

  it("opened by an identity whose identifier has an account there gives an HTTP transport object at the service's origin, and the store keeps the acknowledgement as come in from there", async () => {
    const actor = await actorOf(alice);
    const { run, queryable, offer } = await withAccount(actor);
    expect(offer.terms).toEqual(terms);
    const before = await inboundRowsOf(queryable);
    const transport = await offer.open(actor, keyOf(7));
    expect(transport.schema.link).toBe(http.schema.link);
    const { pathname, origin } = new URL(transport.data.url);
    expect(origin).toBe(run.origin);
    const newRows = (await inboundRowsOf(queryable)).filter(([link]) => !before.some(([held]) => held === link));
    expect(newRows).toHaveLength(1);
    const [[acknowledgement, from] = []] = newRows;
    assert.exists(acknowledgement);
    expect(from).toBe(run.origin);
    const signature = await signatures.read(acknowledgement as Link<never>, queryable.store);
    const { sendId } = (await readObject(queryable.store, signature.object, mailboxAcknowledgementSchema)).data;
    expect(pathname).toBe(`/${hex.encode(sendId)}`);
  });

  it("opened by an identity whose identifier has no account there throws what the service said, and writes nothing", async () => {
    const { origin } = await startService();
    const { queryable, services } = client();
    const {
      link,
      mailboxOffers: [mailbox],
    } = await services.fetch(origin);
    assert.exists(mailbox);
    await expect(mailbox.open(await actorOf(alice), keyOf(7))).rejects.toThrow(/answered 403: .+ has no account here/);
    expect(await inboundRowsOf(queryable)).toEqual([[link, origin]]);
  });
});
