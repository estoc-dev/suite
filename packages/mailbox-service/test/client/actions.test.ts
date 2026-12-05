import { identityKit, signedIdentitySchema } from "@estoc/identity";
import { mailboxKeySchema, mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { encodeObject, type Link, LinkValue, readObject, schemaOf } from "@estoc/object";
import { inboundSchema, perform, recordedStatements, type Store, Tasks, writtenObjectSchema } from "@estoc/store";
import { assert, describe, expect, it } from "vitest";
import {
  acceptAccountOffer,
  accountOfferSchema,
  acknowledgementSchema,
  fetchService,
  mailboxOfferSchema,
  offersOfService,
  openedMailboxSchema,
  openInbox,
  serviceSchema,
} from "../../src/index.ts";
import { serviceRoot, startService, terms } from "../fixtures.ts";
import { personWithRootSecretKey } from "./fixtures.ts";

const { signatures } = identityKit;
const accountOffer = new LinkValue(
  encodeObject(accountOfferSchema, { identity: new LinkValue(serviceRoot.link) }).link,
);
const mailboxOffer = new LinkValue(
  encodeObject(mailboxOfferSchema, { identity: new LinkValue(serviceRoot.link), ...terms }).link,
);
const clock = () => 9_000;
const tasksOf = (store: Store, tasksClock: () => number = Date.now) => new Tasks(store, tasksClock);

async function clientAtService() {
  let postCount = 0;
  const run = await startService({}, (service, request) => {
    postCount += 1;
    return service.fetch(request);
  });
  const { store, signedIdentity } = await personWithRootSecretKey();
  const { result } = await perform(tasksOf(store), fetchService, { origin: run.origin });
  const service = (await signatures.read(result.data.service.link, store)).signedIdentity;
  return {
    origin: run.origin,
    store,
    signedIdentity,
    actor: new LinkValue(signedIdentity.link),
    service: new LinkValue(service.link),
    postCount: () => postCount,
  };
}

async function clientWithAccount() {
  const client = await clientAtService();
  await perform(tasksOf(client.store), acceptAccountOffer, { actor: client.actor, offer: accountOffer });
  return client;
}

const statementsIn = async (store: Store) => recordedStatements.boundTo(await store.snapshot()).members();

function schemasAt(store: Store, links: readonly Link<unknown>[]) {
  return Promise.all(
    links.map(async (link) => {
      const bytes = await store.get(link);
      assert.exists(bytes);
      return schemaOf(bytes);
    }),
  );
}

async function inboundAt(store: Store, link: Link<unknown> | undefined) {
  assert.exists(link);
  return (await readObject(store, link, inboundSchema)).data;
}

describe("Fetch Service", () => {
  it("gives the signature over the Service at the origin", async () => {
    const { origin } = await startService();
    const { store } = await personWithRootSecretKey();

    const { result } = await perform(tasksOf(store), fetchService, { origin });
    const signature = await signatures.read(result.data.service.link, store);
    expect(signature.signedIdentity.identity.identifier).toBe(serviceRoot.link);
    expect((await readObject(store, signature.object, serviceSchema)).data.origin).toBe(origin);
  });

  it("gives a Service whose offers a reader of the store reads, the Account offer and the Mailbox offer of the service", async () => {
    const { origin } = await startService();
    const { store } = await personWithRootSecretKey();

    const { result } = await perform(tasksOf(store), fetchService, { origin });
    const { accountOffers, mailboxOffers } = await offersOfService(result.data.service.link, store);
    expect(accountOffers.map(({ link }) => link)).toEqual([accountOffer.link]);
    expect(mailboxOffers.map(({ link }) => link)).toEqual([mailboxOffer.link]);
  });

  it("commits the bundle it took and the Inbound of it at the time of the task that took it, and nothing else", async () => {
    const { origin } = await startService();
    const { store } = await personWithRootSecretKey();
    const recordedBefore = await statementsIn(store);

    const { result, commits } = await perform(tasksOf(store, clock), fetchService, { origin });
    expect(commits).toHaveLength(2);
    const [bundle, inbound] = commits;
    expect(bundle).toBe(result.data.service.link);
    expect(await inboundAt(store, inbound)).toMatchObject({ bundle: { link: bundle }, at: 9_000 });
    expect(await statementsIn(store)).toEqual([...recordedBefore, inbound]);
  });
});

describe("Accept Account Offer", () => {
  it("gives the service's signature over an acknowledgement of the actor's acceptance of the offer", async () => {
    const { store, signedIdentity, actor } = await clientAtService();

    const { result } = await perform(tasksOf(store), acceptAccountOffer, { actor, offer: accountOffer });
    const acknowledgement = await signatures.read(result.data.acknowledgement.link, store);
    expect(acknowledgement.signedIdentity.identity.identifier).toBe(serviceRoot.link);
    const { acceptance } = (await readObject(store, acknowledgement.object, acknowledgementSchema)).data;
    const acceptanceSignature = await signatures.read(acceptance.link, store);
    expect(acceptanceSignature.object).toBe(accountOffer.link);
    expect(acceptanceSignature.signedIdentity.link).toBe(signedIdentity.link);
  });

  it("commits the acknowledgement it took and the Inbound of it at the time of the task that took it, and nothing else", async () => {
    const { store, actor } = await clientAtService();
    const recordedBefore = await statementsIn(store);

    const { result, commits } = await perform(tasksOf(store, clock), acceptAccountOffer, {
      actor,
      offer: accountOffer,
    });
    expect(commits).toHaveLength(2);
    const [bundle, inbound] = commits;
    expect(bundle).toBe(result.data.acknowledgement.link);
    expect(await inboundAt(store, inbound)).toMatchObject({ bundle: { link: bundle }, at: 9_000 });
    expect(await statementsIn(store)).toEqual([...recordedBefore, inbound]);
  });

  it("says that its actor takes a Signed Identity, and its offer an Account offer", () => {
    expect(acceptAccountOffer.targetSchemas).toEqual({ actor: signedIdentitySchema, offer: accountOfferSchema });
  });

  it("fails for an actor whose keys the store records no Secret Key of, and posts nothing to the service", async () => {
    const { store, service, postCount } = await clientAtService();
    const recordedBefore = await statementsIn(store);

    const request = { actor: service, offer: accountOffer };
    await expect(perform(tasksOf(store), acceptAccountOffer, request)).rejects.toThrow(/no Secret Key/);
    expect(postCount()).toBe(0);
    expect(await statementsIn(store)).toEqual(recordedBefore);
  });
});

describe("Open Inbox", () => {
  it("gives a mailbox at the service, and the Mailbox Key of it that the store records", async () => {
    const { origin, store, actor } = await clientWithAccount();

    const { result } = await perform(tasksOf(store), openInbox, { actor, offer: mailboxOffer });
    const { mailbox, mailboxKey } = result.data;
    const { transport } = (await readObject(store, mailbox.link, mailboxSchema)).data;
    const { url } = (await readObject(store, transport.link, httpTransport.schema)).data;
    expect(new URL(url).origin).toBe(origin);
    expect((await new Post(tasksOf(store), { transports: [] }).inbox(mailboxKey.link)).mailbox).toBe(mailbox.link);
  });

  it("commits the acknowledgement it took, the Inbound of it, the Opened mailbox, the Mailbox Key and the Written Object of the mailbox, and nothing else", async () => {
    const { store, actor } = await clientWithAccount();
    const recordedBefore = await statementsIn(store);

    const { result, commits } = await perform(tasksOf(store, clock), openInbox, { actor, offer: mailboxOffer });
    expect(await schemasAt(store, commits)).toEqual([
      signatures.schema.link,
      inboundSchema.link,
      openedMailboxSchema.link,
      mailboxKeySchema.link,
      writtenObjectSchema.link,
    ]);
    const [acknowledgement, inbound, , mailboxKey, writtenObject] = commits;
    expect(await inboundAt(store, inbound)).toMatchObject({ bundle: { link: acknowledgement }, at: 9_000 });
    expect(mailboxKey).toBe(result.data.mailboxKey.link);
    assert.exists(writtenObject);
    expect((await readObject(store, writtenObject, writtenObjectSchema)).data).toMatchObject({
      object: { link: result.data.mailbox.link },
      at: 9_000,
    });
    expect(await statementsIn(store)).toEqual([...recordedBefore, ...commits.slice(1)]);
  });

  it("says that its actor takes a Signed Identity, and its offer a Mailbox offer", () => {
    expect(openInbox.targetSchemas).toEqual({ actor: signedIdentitySchema, offer: mailboxOfferSchema });
  });

  it("fails for an actor whose keys the store records no Secret Key of, and posts nothing to the service", async () => {
    const { store, service, postCount } = await clientWithAccount();
    const postCountBefore = postCount();
    const recordedBefore = await statementsIn(store);

    const request = { actor: service, offer: mailboxOffer };
    await expect(perform(tasksOf(store), openInbox, request)).rejects.toThrow(/no Secret Key/);
    expect(postCount()).toBe(postCountBefore);
    expect(await statementsIn(store)).toEqual(recordedBefore);
  });
});
