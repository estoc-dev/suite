import { identityKit } from "@estoc/identity";
import { mailboxKeySchema, mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { type Link, LinkValue, readObject, TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { inboundSchema, perform, Tasks, writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { recordedStatementsIn } from "../../../query/test/links-read.ts";
import { fetchService, mailboxOfferSchema, openInbox, serviceSchema } from "../../src/index.ts";
import { memoryQueryable, serviceRoot, startCarrier } from "../fixtures.ts";
import { offer } from "./fixtures.ts";

const { signatures } = identityKit;
const mailboxOffer = new LinkValue(offer.link);
const clock = () => 9_000;
const tasksOf = (queryable: Queryable, tasksClock: () => number = Date.now) => new Tasks(queryable, tasksClock);

async function clientAtCarrier() {
  const { origin, close } = await startCarrier();
  const queryable = memoryQueryable();
  await perform(tasksOf(queryable), fetchService, { origin });
  return { origin, close, queryable };
}

function schemasAt(queryable: Queryable, links: readonly Link<unknown>[]) {
  return Promise.all(
    links.map(async (link) => {
      const blob = await queryable.store.get(link);
      assert.exists(blob);
      return new TaggedObject(blob).descriptor;
    }),
  );
}

async function inboundAt(queryable: Queryable, link: Link<unknown> | undefined) {
  assert.exists(link);
  return (await readObject(queryable.store, link, inboundSchema)).data;
}

describe("Fetch Service", () => {
  it("gives the signature over the Service at the origin", async () => {
    const { origin } = await startCarrier();
    const queryable = memoryQueryable();

    const { result } = await perform(tasksOf(queryable), fetchService, { origin });
    const signature = await signatures.read(result.data.service.link, queryable.store);
    expect(signature.signedIdentity.identity.identifier).toBe(serviceRoot.link);
    expect((await readObject(queryable.store, signature.object, serviceSchema)).data.origin).toBe(origin);
  });

  it("gives the Mailbox offer that the Service lists", async () => {
    const { origin } = await startCarrier();
    const queryable = memoryQueryable();

    const { mailboxOffers } = (await perform(tasksOf(queryable), fetchService, { origin })).result.data;
    expect(mailboxOffers.map(({ link }) => link)).toEqual([mailboxOffer.link]);
  });

  it("commits the bundle it took and the Inbound of it at the time of the task that took it, and nothing else", async () => {
    const { origin } = await startCarrier();
    const queryable = memoryQueryable();
    const recordedBefore = await recordedStatementsIn(queryable);

    const { result, commits } = await perform(tasksOf(queryable, clock), fetchService, { origin });
    expect(commits).toHaveLength(2);
    const [bundle, inbound] = commits;
    expect(bundle).toBe(result.data.service.link);
    expect(await inboundAt(queryable, inbound)).toMatchObject({ bundle: { link: bundle }, at: 9_000 });
    expect(await recordedStatementsIn(queryable)).toEqual([...recordedBefore, inbound].sort());
  });
});

describe("Open Inbox", () => {
  it("gives a mailbox at the carrier, and the Mailbox Key of it that the store records", async () => {
    const { origin, queryable } = await clientAtCarrier();

    const { result } = await perform(tasksOf(queryable), openInbox, { offer: mailboxOffer });
    const { mailbox, mailboxKey } = result.data;
    const { transport } = (await readObject(queryable.store, mailbox.link, mailboxSchema)).data;
    const { url } = (await readObject(queryable.store, transport.link, httpTransport.schema)).data;
    expect(new URL(url).origin).toBe(origin);
    expect((await new Post(tasksOf(queryable), { transports: [] }).inbox(mailboxKey.link)).mailbox).toBe(mailbox.link);
  });

  it("commits the Mailbox Key and the Written Object of the mailbox, and nothing else", async () => {
    const { queryable } = await clientAtCarrier();
    const recordedBefore = await recordedStatementsIn(queryable);

    const { result, commits } = await perform(tasksOf(queryable, clock), openInbox, { offer: mailboxOffer });
    expect(await schemasAt(queryable, commits)).toEqual([mailboxKeySchema.link, writtenObjectSchema.link]);
    const [mailboxKey, writtenObject] = commits;
    expect(mailboxKey).toBe(result.data.mailboxKey.link);
    assert.exists(writtenObject);
    expect((await readObject(queryable.store, writtenObject, writtenObjectSchema)).data).toMatchObject({
      object: { link: result.data.mailbox.link },
      at: 9_000,
    });
    expect(await recordedStatementsIn(queryable)).toEqual([...recordedBefore, ...commits].sort());
  });

  it("says that its offer takes a Mailbox offer", () => {
    expect(openInbox.targetSchemas).toEqual({ offer: mailboxOfferSchema });
  });

  it("fails while the carrier is not reached, and commits nothing", async () => {
    const { queryable, close } = await clientAtCarrier();
    await close();
    const recordedBefore = await recordedStatementsIn(queryable);

    await expect(perform(tasksOf(queryable), openInbox, { offer: mailboxOffer })).rejects.toThrow();
    expect(await recordedStatementsIn(queryable)).toEqual(recordedBefore);
  });
});
