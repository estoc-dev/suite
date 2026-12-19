import { ed25519, eip191 } from "@estoc/identity";
import { encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { peopleHavingSeen, publish, signatures, signer } from "./fixtures.ts";

const note = schema("Note", { text: string() });
const hello = encodeObject(note, { text: "hello" });

describe("a signature by an agent, as identity versions follow one another", () => {
  const [wallet, laptop, phone] = [signer(eip191), signer(ed25519, 2), signer(ed25519, 3)];

  it("is honored when the latest identity version the reader has seen lists its agent, though it carries an earlier one that the reader holds", async () => {
    const first = await publish(wallet, { agents: [laptop.publicKey], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.publicKey, laptop.publicKey], at: 2_000 });
    const signature = await signatures.sign(hello, laptop, first);
    expect(await (await peopleHavingSeen(second)).honors(signature)).toBe(true);
  });

  it("is not honored when the latest identity version the reader has seen no longer lists its agent", async () => {
    const first = await publish(wallet, { agents: [laptop.publicKey, phone.publicKey], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [phone.publicKey], at: 2_000 });
    const signature = await signatures.sign(hello, laptop, first);
    expect(await (await peopleHavingSeen(second)).honors(signature)).toBe(false);
  });

  it("is not honored when the latest identity version the reader has seen lists no agents", async () => {
    const earlier = await publish(wallet, { agents: [laptop.publicKey], at: 1_000 });
    const later = await publish(wallet, { prior: earlier, at: 2_000 });
    const signature = await signatures.sign(hello, laptop, earlier);
    expect(await (await peopleHavingSeen(later)).honors(signature)).toBe(false);
  });

  it("is honored when the latest identity version the reader has seen lists its agent, though the reader does not hold the one it carries", async () => {
    const first = await publish(wallet, { at: 500 });
    const carried = await publish(wallet, { prior: first, agents: [laptop.publicKey], at: 1_000 });
    const later = await publish(wallet, { prior: first, agents: [laptop.publicKey], at: 2_000 });
    const signature = await signatures.sign(hello, laptop, carried);
    expect(await (await peopleHavingSeen(later)).honors(signature)).toBe(true);
  });

  it("is not honored, by an agent newly listed, until the reader holds the identity version that lists it", async () => {
    const first = await publish(wallet, { agents: [laptop.publicKey], at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [laptop.publicKey, phone.publicKey], at: 2_000 });
    const signature = await signatures.sign(hello, phone, second);
    expect(await (await peopleHavingSeen(first)).honors(signature)).toBe(false);
    expect(await (await peopleHavingSeen(second)).honors(signature)).toBe(true);
  });

  it("is honored, against an identity version at the same at that drops its agent, when the one that lists it has the greater link", async () => {
    const first = await publish(wallet, { at: 500 });
    const listing = await publish(wallet, { prior: first, agents: [laptop.publicKey, phone.publicKey], at: 1_000 });
    const dropping = await publish(wallet, { prior: first, agents: [phone.publicKey], at: 1_000 });
    const signature = await signatures.sign(hello, laptop, listing);
    expect(await (await peopleHavingSeen(dropping, listing)).honors(signature)).toBe(listing.link > dropping.link);
  });

  it("is not honored when the reader holds no identity versions", async () => {
    const first = await publish(wallet, { agents: [laptop.publicKey], at: 1_000 });
    const signature = await signatures.sign(hello, laptop, first);
    expect(await (await peopleHavingSeen()).honors(signature)).toBe(false);
  });
});

describe("a signature by a root", () => {
  const [wallet, laptop] = [signer(eip191), signer(ed25519, 2)];

  it("is honored whichever agents the latest identity version the reader has seen lists", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const later = await publish(wallet, { prior: published, agents: [laptop.publicKey], at: 2_000 });
    const signature = await signatures.sign(hello, wallet, published);
    expect(await (await peopleHavingSeen(later)).honors(signature)).toBe(true);
  });
});

describe("a signature by an identity version on one branch, against a later one on another", () => {
  const [wallet, laptop] = [signer(eip191), signer(ed25519, 2)];

  it("is honored when the later one lists its key, and not when it does not", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const listing = await publish(wallet, { prior: first, agents: [laptop.publicKey], at: 2_000 });
    const signature = await signatures.sign(hello, laptop, listing);
    const laterListing = await publish(wallet, { prior: first, agents: [laptop.publicKey], at: 3_000 });
    const laterDropping = await publish(wallet, { prior: first, at: 3_000 });
    expect(await (await peopleHavingSeen(listing, laterListing)).honors(signature)).toBe(true);
    expect(await (await peopleHavingSeen(listing, laterDropping)).honors(signature)).toBe(false);
  });

  it("by the root is honored", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const branch = await publish(wallet, { prior: first, agents: [laptop.publicKey], at: 2_000 });
    const later = await publish(wallet, { prior: first, at: 3_000 });
    const people = await peopleHavingSeen(branch, later);
    expect(await people.honors(await signatures.sign(hello, wallet, branch))).toBe(true);
  });
});
