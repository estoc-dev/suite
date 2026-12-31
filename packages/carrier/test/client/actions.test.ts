import { encodeBundle } from "@estoc/bundle";
import { mailboxKeySchema, mailboxSchema, readInbox } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { AbsentBlob, type BlobAt, DataObject, encodeObject, type Link } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { ActionHost, inboundSchema, writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { readHeldLinks, readRootLinks } from "../../../query/test/links-read.ts";
import { linksOf, readCollectionRootLinks } from "../../../task/test/hosts.ts";
import { fetchMailboxOffer, mailboxOfferSchema, openInbox, originSchema } from "../../src/index.ts";
import type { Mailboxes } from "../../src/mailboxes.ts";
import { memoryCarrier, memoryQueryable, offerAt, startCarrier, startServer, terms } from "../fixtures.ts";

const clock = () => 9_000;
const hostOf = (queryable: Queryable, clock: () => number = Date.now) => new ActionHost(queryable, clock);

async function fetchOffer(origin: string, queryable: Queryable) {
  const { result } = await hostOf(queryable).perform(
    fetchMailboxOffer,
    encodeObject(fetchMailboxOffer.requestSchema, { origin }),
  );
  return result.readLinkedBlob(result.data.mailboxOffer.link);
}

async function clientAtCarrier() {
  const { origin, mailboxes, close } = await startCarrier();
  const queryable = memoryQueryable();
  return { origin, mailboxes, close, queryable, offer: await fetchOffer(origin, queryable) };
}

async function openInboxAndReadUrl(
  offer: BlobAt<DataObject<typeof mailboxOfferSchema>>,
  queryable: Queryable,
): Promise<URL> {
  const { mailbox } = (await hostOf(queryable).perform(openInbox, encodeObject(openInbox.requestSchema, { offer })))
    .result.data;
  const { transport } = new DataObject(await (await queryable.store.readHead()).readObject(mailbox.link), mailboxSchema)
    .data;
  return new URL(
    new DataObject(await (await queryable.store.readHead()).readObject(transport.link), httpTransport.schema).data.url,
  );
}

const isOpenAt = async (mailboxes: Mailboxes, { pathname }: URL): Promise<boolean> =>
  (await mailboxes.mailboxWithKey(pathname.slice(1))) !== undefined;

function schemasAt(queryable: Queryable, links: readonly Link<unknown>[]) {
  return Promise.all(
    links.map(async (link) => {
      return (await (await queryable.store.readHead()).readObject(link)).type;
    }),
  );
}

async function inboundAt(queryable: Queryable, link: Link<unknown> | undefined) {
  assert.exists(link);
  return new DataObject(await (await queryable.store.readHead()).readObject(link), inboundSchema);
}

describe("Fetch Mailbox Offer", () => {
  it("gives the Mailbox offer of the carrier at the origin, which the store then holds", async () => {
    const { origin, queryable, offer } = await clientAtCarrier();
    expect(
      new DataObject(await (await queryable.store.readHead()).readObject(offer.link), mailboxOfferSchema).data,
    ).toEqual({ origin, ...terms });
  });

  it("commits the Inbound of the offer it took from that origin, and nothing else", async () => {
    const { origin } = await startCarrier();
    const queryable = memoryQueryable();
    const rootLinksBefore = await readRootLinks(queryable);

    const { result, roots } = await hostOf(queryable, clock).perform(
      fetchMailboxOffer,
      encodeObject(fetchMailboxOffer.requestSchema, { origin }),
    );
    expect(linksOf(roots)).toHaveLength(1);
    const [inbound] = linksOf(roots);
    const received = await inboundAt(queryable, inbound);
    expect(await readCollectionRootLinks(received)).toEqual([result.data.mailboxOffer.link]);
    const { via, from } = received.data;
    expect(from).toBeUndefined();
    assert.exists(via);
    expect(new DataObject(await (await queryable.store.readHead()).readObject(via.link), originSchema).data).toEqual({
      origin,
    });
    expect(await readRootLinks(queryable)).toEqual([...rootLinksBefore, inbound].sort());
  });

  it.each([
    ["a url with a path", "https://mail.example/inbox"],
    ["plain http to another machine", "http://mail.example"],
    ["not a url", "mail.example"],
  ])("refuses %s as the origin", async (_, origin) => {
    await expect(fetchOffer(origin, memoryQueryable())).rejects.toThrow();
  });

  it("refuses an offer that the carrier gives without its schema, and commits nothing", async () => {
    let answer = new Uint8Array();
    const { origin } = await startServer(async () => new Response(answer));
    const offer = offerAt(origin);
    answer = encodeBundle(offer.link, [offer]);
    const queryable = memoryQueryable();
    const heldBefore = await readHeldLinks(queryable);

    await expect(fetchOffer(origin, queryable)).rejects.toThrow(new AbsentBlob(mailboxOfferSchema.link));
    expect(await readHeldLinks(queryable)).toEqual(heldBefore);
  });

  it("refuses an offer that names another origin, and commits nothing", async () => {
    const { carrier } = memoryCarrier({ origin: "https://mail.example" });
    const { origin } = await startServer((request) => carrier.fetch(request));
    const queryable = memoryQueryable();
    const heldBefore = await readHeldLinks(queryable);

    await expect(fetchOffer(origin, queryable)).rejects.toThrow(/names https:\/\/mail\.example/);
    expect(await readHeldLinks(queryable)).toEqual(heldBefore);
  });
});

describe("Open Inbox", () => {
  it("gives a mailbox at the carrier, and the Mailbox Key of it that the store records", async () => {
    const { origin, queryable, offer } = await clientAtCarrier();

    const { result } = await hostOf(queryable).perform(openInbox, encodeObject(openInbox.requestSchema, { offer }));
    const { mailbox, mailboxKey } = result.data;
    const { transport } = new DataObject(
      await (await queryable.store.readHead()).readObject(mailbox.link),
      mailboxSchema,
    ).data;
    const { url } = new DataObject(
      await (await queryable.store.readHead()).readObject(transport.link),
      httpTransport.schema,
    ).data;
    expect(new URL(url).origin).toBe(origin);
    const inbox = await readInbox(mailboxKey.link, await hostOf(queryable).reading());
    expect(inbox.mailbox.link).toBe(mailbox.link);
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
    const rootLinksBefore = await readRootLinks(queryable);

    const { result, roots } = await hostOf(queryable, clock).perform(
      openInbox,
      encodeObject(openInbox.requestSchema, { offer }),
    );
    expect(await schemasAt(queryable, linksOf(roots))).toEqual([mailboxKeySchema.link, writtenObjectSchema.link]);
    const [mailboxKey, writtenObject] = linksOf(roots);
    expect(mailboxKey).toBe(result.data.mailboxKey.link);
    assert.exists(writtenObject);
    expect(
      new DataObject(await (await queryable.store.readHead()).readObject(writtenObject), writtenObjectSchema).data,
    ).toMatchObject({
      object: { link: result.data.mailbox.link },
      at: 9_000,
    });
    expect(await readRootLinks(queryable)).toEqual([...rootLinksBefore, ...linksOf(roots)].sort());
  });

  it("says that its offer takes a Mailbox offer", () => {
    expect(openInbox.targetSchemas).toEqual({ offer: mailboxOfferSchema });
  });

  it("fails while the carrier is not reached, and commits nothing", async () => {
    const { queryable, close, offer } = await clientAtCarrier();
    await close();
    const heldBefore = await readHeldLinks(queryable);

    await expect(
      hostOf(queryable).perform(openInbox, encodeObject(openInbox.requestSchema, { offer })),
    ).rejects.toThrow();
    expect(await readHeldLinks(queryable)).toEqual(heldBefore);
  });
});
