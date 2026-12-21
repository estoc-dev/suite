import { httpTransport } from "@estoc/mailbox/http";
import { Closure, schemaRoot } from "@estoc/object";
import { hex } from "@scure/base";
import { describe, expect, it } from "vitest";
import { MailboxOffer } from "../../src/client/mailbox-offer.ts";
import { mailboxOfferSchema } from "../../src/schemas.ts";
import { memoryCarrier, offerAt, startCarrier, startServer, terms } from "../fixtures.ts";
import { fetchOfferAt } from "./fixtures.ts";

const publicKey = new Uint8Array(32).fill(7);

describe("a carrier's offer of mailboxes", () => {
  it("is the one that the carrier at an origin answers with, which names that origin", async () => {
    const { origin } = await startCarrier();
    expect((await fetchOfferAt(origin)).object.data).toEqual({ origin, ...terms });
  });

  it("reads its closure from what the carrier answered with", async () => {
    const offer = await fetchOfferAt((await startCarrier()).origin);
    const { blobs } = await Closure.readFrom(offer.object);
    expect([...blobs.keys()].sort()).toEqual([offer.link, mailboxOfferSchema.link, schemaRoot.link].sort());
  });

  it("is refused when it names another origin than the one that answered with it", async () => {
    const { carrier } = memoryCarrier({ origin: "https://mail.example" });
    const { origin } = await startServer((request) => carrier.fetch(request));
    await expect(fetchOfferAt(origin)).rejects.toThrow(`the Mailbox offer at ${origin} names https://mail.example`);
  });

  it("opens a mailbox for a public key on its terms, and gives an HTTP transport object at the carrier's origin with the key as its path", async () => {
    const { origin, mailboxes } = await startCarrier();
    const transport = await (await fetchOfferAt(origin)).open(publicKey);
    expect(transport.schema.link).toBe(httpTransport.schema.link);
    expect(transport.data.url).toBe(`${origin}/${hex.encode(publicKey)}`);
    expect(await mailboxes.mailboxWithKey(hex.encode(publicKey))).toMatchObject({ terms });
  });

  it("gives the same transport object when the same key is opened again", async () => {
    const offer = await fetchOfferAt((await startCarrier()).origin);
    expect((await offer.open(publicKey)).link).toBe((await offer.open(publicKey)).link);
  });

  it("throws what the carrier said when it refuses the key", async () => {
    const offer = await fetchOfferAt((await startCarrier()).origin);
    await expect(offer.open(publicKey.subarray(1))).rejects.toThrow(/answered 400: a mailbox is opened by/);
  });

  it("opens no mailbox on terms that the carrier at the origin it names does not offer", async () => {
    const { origin, mailboxes } = await startCarrier();
    const offer = new MailboxOffer(offerAt(origin, { ...terms, quotaBytes: terms.quotaBytes + 1 }));
    await expect(offer.open(publicKey)).rejects.toThrow(/answered 404/);
    expect(await mailboxes.mailboxWithKey(hex.encode(publicKey))).toBeUndefined();
  });
});
