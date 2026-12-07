import { LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { earliestArrivals, perform, writtenObjectSchema } from "@estoc/store";
import { assert, describe, expect, it } from "vitest";
import { cardSchema, makeCard } from "../src/index.ts";
import {
  blobCountOf,
  type HeldObject,
  mailboxNamed,
  publish,
  recordedIn,
  recordSecretKey,
  secretKey,
  signatures,
  storeHolding,
  tasksOver,
} from "./fixtures.ts";

const aliceKey = secretKey(1);
const alice = await publish(aliceKey.signer, { at: 0 });
const mailbox = mailboxNamed("alice");
const request = { actor: new LinkValue(alice.link), name: "Alice", mailbox: new LinkValue(mailbox.link) };

async function aliceStore(...held: readonly HeldObject[]) {
  const store = await storeHolding(alice, ...held);
  await recordSecretKey(store, aliceKey);
  return store;
}

describe("Make Card", () => {
  it("gives a Signature by the actor over a Card of the name and the mailbox it is asked for, at the time of the reading", async () => {
    const store = await aliceStore(mailbox);
    const { result } = await perform(tasksOver(store, 2_000), makeCard, request);
    const signature = await signatures.read(result.data.card.link, store);
    expect(signature.signedIdentity.link).toBe(alice.link);
    expect((await readObject(store, signature.object, cardSchema)).data).toEqual({
      name: "Alice",
      mailbox: request.mailbox,
      at: 2_000,
    });
  });

  it("signs by the current version of the identity, asked with an earlier one", async () => {
    const laterAlice = await publish(aliceKey.signer, { prior: alice, at: 500 });
    const store = await aliceStore(laterAlice, mailbox);
    const { result } = await perform(tasksOver(store), makeCard, request);
    expect((await signatures.read(result.data.card.link, store)).signedIdentity.link).toBe(laterAlice.link);
  });

  it("commits the Signature and a Written Object of it at the time of the reading, and nothing else", async () => {
    const store = await aliceStore(mailbox);
    const recordedBefore = await recordedIn(store);
    const { result, commits } = await perform(tasksOver(store, 2_000), makeCard, request);
    const [first, ...statements] = commits;
    expect(first).toBe(result.data.card.link);
    expect(statements).toHaveLength(1);
    expect(await recordedIn(store)).toEqual(expect.arrayContaining([...recordedBefore, ...statements]));
    const [statement] = statements;
    assert.exists(statement);
    const writtenObject = await readObjectNaming(store, statement, writtenObjectSchema);
    expect(writtenObject?.data).toEqual({ object: result.data.card, at: 2_000 });
  });

  it("gives a Signature whose earliest arrival is at the time of the reading", async () => {
    const store = await aliceStore(mailbox);
    const { result } = await perform(tasksOver(store, 2_000), makeCard, request);
    const arrivals = earliestArrivals.rowsWhere("object", new LinkValue(result.data.card.link));
    const times: number[] = [];
    for await (const { data } of arrivals.boundTo(await store.snapshot())) times.push(data.at);
    expect(times).toEqual([2_000]);
  });

  it.each([
    ["actor", { ...request, actor: new LinkValue(mailbox.link) }],
    ["mailbox", { ...request, mailbox: new LinkValue(alice.link) }],
  ])("fails for a link under %s to an object of another schema, and writes nothing", async (_, misfit) => {
    const store = await aliceStore(mailbox);
    const blobCount = await blobCountOf(store);
    // @ts-expect-error the links of a request say what each is to, and one of these is to something else
    await expect(perform(tasksOver(store), makeCard, misfit)).rejects.toThrow();
    expect(await blobCountOf(store)).toBe(blobCount);
  });

  it("fails for a mailbox the store does not hold, and writes nothing", async () => {
    const store = await aliceStore();
    const blobCount = await blobCountOf(store);
    await expect(perform(tasksOver(store), makeCard, request)).rejects.toThrow(mailbox.link);
    expect(await blobCountOf(store)).toBe(blobCount);
  });

  it("fails for an actor of whose keys the store records no Secret Key, and writes nothing", async () => {
    const store = await storeHolding(alice, mailbox);
    const blobCount = await blobCountOf(store);
    await expect(perform(tasksOver(store), makeCard, request)).rejects.toThrow(alice.link);
    expect(await blobCountOf(store)).toBe(blobCount);
  });
});
