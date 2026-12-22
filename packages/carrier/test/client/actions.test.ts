import { encodeBundle } from "@estoc/bundle";
import { mailboxKeySchema, mailboxSchema, Post } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { DataObject, encodeObject, type Link, type Reference, schemaRoot } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { RefusedBatch } from "@estoc/store";
import { inboundSchema, perform, Tasks, writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { heldLinksIn, recordedStatementsIn } from "../../../query/test/links-read.ts";
import { fetchMailboxOffer, mailboxOfferSchema, openInbox, originSchema } from "../../src/index.ts";
import type { Mailboxes } from "../../src/mailboxes.ts";
import { memoryCarrier, memoryQueryable, offerAt, startCarrier, startServer, terms } from "../fixtures.ts";

const clock = () => 9_000;
const tasksOf = (queryable: Queryable, tasksClock: () => number = Date.now) => new Tasks(queryable, tasksClock);

const fetchOffer = async (origin: string, queryable: Queryable) =>
  (await perform(tasksOf(queryable), fetchMailboxOffer, encodeObject(fetchMailboxOffer.requestSchema, { origin })))
    .result.data.mailboxOffer;

async function clientAtCarrier() {
  const { origin, mailboxes, close } = await startCarrier();
  const queryable = memoryQueryable();
  return { origin, mailboxes, close, queryable, offer: await fetchOffer(origin, queryable) };
}

async function openInboxAndReadUrl(
  offer: Reference<DataObject<typeof mailboxOfferSchema>>,
  queryable: Queryable,
): Promise<URL> {
  const { mailbox } = (await perform(tasksOf(queryable), openInbox, encodeObject(openInbox.requestSchema, { offer })))
    .result.data;
  const { transport } = new DataObject(await (await queryable.store.snapshot()).readObject(mailbox.link), mailboxSchema)
    .data;
  return new URL(
    new DataObject(await (await queryable.store.snapshot()).readObject(transport.link), httpTransport.schema).data.url,
  );
}

const isOpenAt = async (mailboxes: Mailboxes, { pathname }: URL): Promise<boolean> =>
  (await mailboxes.mailboxWithKey(pathname.slice(1))) !== undefined;

function schemasAt(queryable: Queryable, links: readonly Link<unknown>[]) {
  return Promise.all(
    links.map(async (link) => {
      return (await (await queryable.store.snapshot()).readObject(link)).type;
    }),
  );
}

async function inboundAt(queryable: Queryable, link: Link<unknown> | undefined) {
  assert.exists(link);
  return new DataObject(await (await queryable.store.snapshot()).readObject(link), inboundSchema).data;
}

describe("Fetch Mailbox Offer", () => {
  it("gives the Mailbox offer of the carrier at the origin, which the store then holds", async () => {
    const { origin, queryable, offer } = await clientAtCarrier();
    expect(
      new DataObject(await (await queryable.store.snapshot()).readObject(offer.link), mailboxOfferSchema).data,
    ).toEqual({ origin, ...terms });
  });

  it("commits the offer it took and the Inbound of it from that origin at the time of the task that took it, and nothing else", async () => {
    const { origin } = await startCarrier();
    const queryable = memoryQueryable();
    const recordedBefore = await recordedStatementsIn(queryable);

    const { result, commits } = await perform(
      tasksOf(queryable, clock),
      fetchMailboxOffer,
      encodeObject(fetchMailboxOffer.requestSchema, { origin }),
    );
    expect(commits).toHaveLength(2);
    const [bundle, inbound] = commits;
    expect(bundle).toBe(result.data.mailboxOffer.link);
    const { via, ...received } = await inboundAt(queryable, inbound);
    expect(received).toEqual({ bundle: result.data.mailboxOffer, at: 9_000 });
    assert.exists(via);
    expect(new DataObject(await (await queryable.store.snapshot()).readObject(via.link), originSchema).data).toEqual({
      origin,
    });
    expect(await recordedStatementsIn(queryable)).toEqual([...recordedBefore, inbound].sort());
  });

  it.each([
    ["a url with a path", "https://mail.example/inbox"],
    ["plain http to another machine", "http://mail.example"],
    ["not a url", "mail.example"],
  ])("refuses %s as the origin", async (_, origin) => {
    await expect(fetchOffer(origin, memoryQueryable())).rejects.toThrow();
  });

  it("takes an offer that the carrier gives without the blobs that the store holds, and none that leaves out what the store lacks", async () => {
    let answer = new Uint8Array();
    const { origin } = await startServer(async () => new Response(answer));
    const [first, second] = [offerAt(origin), offerAt(origin, { ...terms, quotaBytes: terms.quotaBytes + 1 })];
    const queryable = memoryQueryable();
    answer = encodeBundle(first.link, [first, mailboxOfferSchema, schemaRoot]);
    await fetchOffer(origin, queryable);
    answer = encodeBundle(second.link, [second]);
    expect((await fetchOffer(origin, queryable)).link).toBe(second.link);
    expect(
      new DataObject(await (await queryable.store.snapshot()).readObject(second.link), mailboxOfferSchema).data,
    ).toEqual(second.data);

    const emptyQueryable = memoryQueryable();
    const heldBefore = await heldLinksIn(emptyQueryable);
    await expect(fetchOffer(origin, emptyQueryable)).rejects.toThrow(RefusedBatch);
    expect(await heldLinksIn(emptyQueryable)).toEqual(heldBefore);
  });

  it("refuses an offer that names another origin, and commits nothing", async () => {
    const { carrier } = memoryCarrier({ origin: "https://mail.example" });
    const { origin } = await startServer((request) => carrier.fetch(request));
    const queryable = memoryQueryable();
    const heldBefore = await heldLinksIn(queryable);

    await expect(fetchOffer(origin, queryable)).rejects.toThrow(/names https:\/\/mail\.example/);
    expect(await heldLinksIn(queryable)).toEqual(heldBefore);
  });
});

describe("Open Inbox", () => {
  it("gives a mailbox at the carrier, and the Mailbox Key of it that the store records", async () => {
    const { origin, queryable, offer } = await clientAtCarrier();

    const { result } = await perform(tasksOf(queryable), openInbox, encodeObject(openInbox.requestSchema, { offer }));
    const { mailbox, mailboxKey } = result.data;
    const { transport } = new DataObject(
      await (await queryable.store.snapshot()).readObject(mailbox.link),
      mailboxSchema,
    ).data;
    const { url } = new DataObject(
      await (await queryable.store.snapshot()).readObject(transport.link),
      httpTransport.schema,
    ).data;
    expect(new URL(url).origin).toBe(origin);
    expect((await new Post(tasksOf(queryable), { transports: [] }).inbox(mailboxKey.link)).mailbox).toBe(mailbox.link);
  });

  it("opens the mailbox at the carrier whose offer it is given, of two on the same terms whose offers the store holds", async () => {
    const [first, second] = [await startCarrier(), await startCarrier()];
    const queryable = memoryQueryable();
    const firstOffer = await fetchOffer(first.origin, queryable);
    await fetchOffer(second.origin, queryable);

    const url = await openInboxAndReadUrl(firstOffer, queryable);
    expect(url.origin).toBe(first.origin);
    expect(await isOpenAt(first.mailboxes, url)).toBe(true);
    expect(await isOpenAt(second.mailboxes, url)).toBe(false);
  });

  it("commits the Mailbox Key and the Written Object of the mailbox, and nothing else", async () => {
    const { queryable, offer } = await clientAtCarrier();
    const recordedBefore = await recordedStatementsIn(queryable);

    const { result, commits } = await perform(
      tasksOf(queryable, clock),
      openInbox,
      encodeObject(openInbox.requestSchema, { offer }),
    );
    expect(await schemasAt(queryable, commits)).toEqual([mailboxKeySchema.link, writtenObjectSchema.link]);
    const [mailboxKey, writtenObject] = commits;
    expect(mailboxKey).toBe(result.data.mailboxKey.link);
    assert.exists(writtenObject);
    expect(
      new DataObject(await (await queryable.store.snapshot()).readObject(writtenObject), writtenObjectSchema).data,
    ).toMatchObject({
      object: { link: result.data.mailbox.link },
      at: 9_000,
    });
    expect(await recordedStatementsIn(queryable)).toEqual([...recordedBefore, ...commits].sort());
  });

  it("says that its offer takes a Mailbox offer", () => {
    expect(openInbox.targetSchemas).toEqual({ offer: mailboxOfferSchema });
  });

  it("fails while the carrier is not reached, and commits nothing", async () => {
    const { queryable, close, offer } = await clientAtCarrier();
    await close();
    const heldBefore = await heldLinksIn(queryable);

    await expect(
      perform(tasksOf(queryable), openInbox, encodeObject(openInbox.requestSchema, { offer })),
    ).rejects.toThrow();
    expect(await heldLinksIn(queryable)).toEqual(heldBefore);
  });
});
