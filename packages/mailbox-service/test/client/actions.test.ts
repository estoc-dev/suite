import type { CollectionQueryable } from "@estoc/collection";
import { recordedStatements } from "@estoc/collection";
import { identityKit, signedIdentitySchema } from "@estoc/identity";
import { mailboxKeySchema, mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { encodeObject, type Link, LinkValue, readObject, schemaOf } from "@estoc/object";
import { inboundSchema, perform, Tasks, writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import {
  acceptAccountOffer,
  accountOfferSchema,
  acknowledgementSchema,
  fetchService,
  mailboxOfferSchema,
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
const tasksOf = (queryable: CollectionQueryable, tasksClock: () => number = Date.now) =>
  new Tasks(queryable, tasksClock);

async function clientAtService() {
  let postCount = 0;
  const run = await startService({}, (service, request) => {
    postCount += 1;
    return service.fetch(request);
  });
  const { queryable, signedIdentity } = await personWithRootSecretKey();
  const { result } = await perform(tasksOf(queryable), fetchService, { origin: run.origin });
  const service = (await signatures.read(result.data.service.link, queryable.store)).signedIdentity;
  return {
    origin: run.origin,
    queryable,
    signedIdentity,
    actor: new LinkValue(signedIdentity.link),
    service: new LinkValue(service.link),
    postCount: () => postCount,
  };
}

async function clientWithAccount() {
  const client = await clientAtService();
  await perform(tasksOf(client.queryable), acceptAccountOffer, { actor: client.actor, offer: accountOffer });
  return client;
}

const statementsIn = async (queryable: CollectionQueryable) =>
  queryable.sourceAt(await queryable.store.snapshot()).membersOf(recordedStatements);

function schemasAt(queryable: CollectionQueryable, links: readonly Link<unknown>[]) {
  return Promise.all(
    links.map(async (link) => {
      const bytes = await queryable.store.get(link);
      assert.exists(bytes);
      return schemaOf(bytes);
    }),
  );
}

async function inboundAt(queryable: CollectionQueryable, link: Link<unknown> | undefined) {
  assert.exists(link);
  return (await readObject(queryable.store, link, inboundSchema)).data;
}

describe("Fetch Service", () => {
  it("gives the signature over the Service at the origin", async () => {
    const { origin } = await startService();
    const { queryable } = await personWithRootSecretKey();

    const { result } = await perform(tasksOf(queryable), fetchService, { origin });
    const signature = await signatures.read(result.data.service.link, queryable.store);
    expect(signature.signedIdentity.identity.identifier).toBe(serviceRoot.link);
    expect((await readObject(queryable.store, signature.object, serviceSchema)).data.origin).toBe(origin);
  });

  it("gives the Account offer and the Mailbox offer that the Service lists", async () => {
    const { origin } = await startService();
    const { queryable } = await personWithRootSecretKey();

    const { accountOffers, mailboxOffers } = (await perform(tasksOf(queryable), fetchService, { origin })).result.data;
    expect(accountOffers.map(({ link }) => link)).toEqual([accountOffer.link]);
    expect(mailboxOffers.map(({ link }) => link)).toEqual([mailboxOffer.link]);
  });

  it("commits the bundle it took and the Inbound of it at the time of the task that took it, and nothing else", async () => {
    const { origin } = await startService();
    const { queryable } = await personWithRootSecretKey();
    const recordedBefore = await statementsIn(queryable);

    const { result, commits } = await perform(tasksOf(queryable, clock), fetchService, { origin });
    expect(commits).toHaveLength(2);
    const [bundle, inbound] = commits;
    expect(bundle).toBe(result.data.service.link);
    expect(await inboundAt(queryable, inbound)).toMatchObject({ bundle: { link: bundle }, at: 9_000 });
    expect(await statementsIn(queryable)).toEqual([...recordedBefore, inbound]);
  });
});

describe("Accept Account Offer", () => {
  it("gives the service's signature over an acknowledgement of the actor's acceptance of the offer", async () => {
    const { queryable, signedIdentity, actor } = await clientAtService();

    const { result } = await perform(tasksOf(queryable), acceptAccountOffer, { actor, offer: accountOffer });
    const acknowledgement = await signatures.read(result.data.acknowledgement.link, queryable.store);
    expect(acknowledgement.signedIdentity.identity.identifier).toBe(serviceRoot.link);
    const { acceptance } = (await readObject(queryable.store, acknowledgement.object, acknowledgementSchema)).data;
    const acceptanceSignature = await signatures.read(acceptance.link, queryable.store);
    expect(acceptanceSignature.object).toBe(accountOffer.link);
    expect(acceptanceSignature.signedIdentity.link).toBe(signedIdentity.link);
  });

  it("commits the acknowledgement it took and the Inbound of it at the time of the task that took it, and nothing else", async () => {
    const { queryable, actor } = await clientAtService();
    const recordedBefore = await statementsIn(queryable);

    const { result, commits } = await perform(tasksOf(queryable, clock), acceptAccountOffer, {
      actor,
      offer: accountOffer,
    });
    expect(commits).toHaveLength(2);
    const [bundle, inbound] = commits;
    expect(bundle).toBe(result.data.acknowledgement.link);
    expect(await inboundAt(queryable, inbound)).toMatchObject({ bundle: { link: bundle }, at: 9_000 });
    expect(await statementsIn(queryable)).toEqual([...recordedBefore, inbound]);
  });

  it("says that its actor takes a Signed Identity, and its offer an Account offer", () => {
    expect(acceptAccountOffer.targetSchemas).toEqual({ actor: signedIdentitySchema, offer: accountOfferSchema });
  });

  it("fails for an actor whose keys the store records no Secret Key of, and posts nothing to the service", async () => {
    const { queryable, service, postCount } = await clientAtService();
    const recordedBefore = await statementsIn(queryable);

    const request = { actor: service, offer: accountOffer };
    await expect(perform(tasksOf(queryable), acceptAccountOffer, request)).rejects.toThrow(/no Secret Key/);
    expect(postCount()).toBe(0);
    expect(await statementsIn(queryable)).toEqual(recordedBefore);
  });
});

describe("Open Inbox", () => {
  it("gives a mailbox at the service, and the Mailbox Key of it that the store records", async () => {
    const { origin, queryable, actor } = await clientWithAccount();

    const { result } = await perform(tasksOf(queryable), openInbox, { actor, offer: mailboxOffer });
    const { mailbox, mailboxKey } = result.data;
    const { transport } = (await readObject(queryable.store, mailbox.link, mailboxSchema)).data;
    const { url } = (await readObject(queryable.store, transport.link, httpTransport.schema)).data;
    expect(new URL(url).origin).toBe(origin);
    expect((await new Post(tasksOf(queryable), { transports: [] }).inbox(mailboxKey.link)).mailbox).toBe(mailbox.link);
  });

  it("commits the acknowledgement it took, the Inbound of it, the Opened mailbox, the Mailbox Key and the Written Object of the mailbox, and nothing else", async () => {
    const { queryable, actor } = await clientWithAccount();
    const recordedBefore = await statementsIn(queryable);

    const { result, commits } = await perform(tasksOf(queryable, clock), openInbox, { actor, offer: mailboxOffer });
    expect(await schemasAt(queryable, commits)).toEqual([
      signatures.schema.link,
      inboundSchema.link,
      openedMailboxSchema.link,
      mailboxKeySchema.link,
      writtenObjectSchema.link,
    ]);
    const [acknowledgement, inbound, , mailboxKey, writtenObject] = commits;
    expect(await inboundAt(queryable, inbound)).toMatchObject({ bundle: { link: acknowledgement }, at: 9_000 });
    expect(mailboxKey).toBe(result.data.mailboxKey.link);
    assert.exists(writtenObject);
    expect((await readObject(queryable.store, writtenObject, writtenObjectSchema)).data).toMatchObject({
      object: { link: result.data.mailbox.link },
      at: 9_000,
    });
    expect(await statementsIn(queryable)).toEqual([...recordedBefore, ...commits.slice(1)]);
  });

  it("says that its actor takes a Signed Identity, and its offer a Mailbox offer", () => {
    expect(openInbox.targetSchemas).toEqual({ actor: signedIdentitySchema, offer: mailboxOfferSchema });
  });

  it("fails for an actor whose keys the store records no Secret Key of, and posts nothing to the service", async () => {
    const { queryable, service, postCount } = await clientWithAccount();
    const postCountBefore = postCount();
    const recordedBefore = await statementsIn(queryable);

    const request = { actor: service, offer: mailboxOffer };
    await expect(perform(tasksOf(queryable), openInbox, request)).rejects.toThrow(/no Secret Key/);
    expect(postCount()).toBe(postCountBefore);
    expect(await statementsIn(queryable)).toEqual(recordedBefore);
  });
});
