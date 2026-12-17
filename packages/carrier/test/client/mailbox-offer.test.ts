import { httpTransport } from "@estoc/mailbox/http";
import { hex } from "@scure/base";
import { describe, expect, it } from "vitest";
import { startCarrier, terms } from "../fixtures.ts";
import { client, mailboxOfferAt } from "./fixtures.ts";

const publicKey = new Uint8Array(32).fill(7);

describe("a carrier's offer of mailboxes", () => {
  it("opens a mailbox for a public key on its terms, and gives an HTTP transport object at the carrier's origin with the key as its path", async () => {
    const { origin, mailboxes } = await startCarrier();
    const offer = await mailboxOfferAt(client().services, origin);
    expect(offer.terms).toEqual(terms);
    const transport = await offer.open(publicKey);
    expect(transport.schema.link).toBe(httpTransport.schema.link);
    expect(transport.data.url).toBe(`${origin}/${hex.encode(publicKey)}`);
    expect(await mailboxes.mailboxWithKey(hex.encode(publicKey))).toMatchObject({ terms });
  });

  it("gives the same transport object when the same key is opened again", async () => {
    const offer = await mailboxOfferAt(client().services, (await startCarrier()).origin);
    expect((await offer.open(publicKey)).link).toBe((await offer.open(publicKey)).link);
  });

  it("throws what the carrier said when it refuses the key", async () => {
    const offer = await mailboxOfferAt(client().services, (await startCarrier()).origin);
    await expect(offer.open(publicKey.subarray(1))).rejects.toThrow(/answered 400: a mailbox is opened by/);
  });
});
