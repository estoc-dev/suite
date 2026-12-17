import { LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { QueryableSnapshot } from "@estoc/query";
import { earliestArrivals, perform, writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { recordedStatementsIn } from "../../query/test/links-read.ts";
import { cardSchema, makeCard } from "../src/index.ts";
import {
  type HeldObject,
  mailboxNamed,
  publish,
  queryableHolding,
  recordSecretKey,
  revisionOf,
  secretKey,
  signatures,
  tasksOver,
  writtenCardsIn,
} from "./fixtures.ts";

const [aliceKey, bobKey] = [secretKey(1), secretKey(2)];
const [alice, bob] = [await publish(aliceKey.signer, { at: 0 }), await publish(bobKey.signer, { at: 0 })];
const mailbox = mailboxNamed("alice");
const request = { actor: new LinkValue(alice.link), name: "Alice", mailbox: new LinkValue(mailbox.link) };

async function aliceQueryable(...held: readonly HeldObject[]) {
  const queryable = await queryableHolding(alice, ...held);
  await recordSecretKey(queryable.store, aliceKey);
  return queryable;
}

describe("Make Card", () => {
  it("gives a Signature by the actor over a Card of the name and the mailbox it is asked for, at the time of the reading", async () => {
    const queryable = await aliceQueryable(mailbox);
    const { result } = await perform(tasksOver(queryable, 2_000), makeCard, request);
    const signature = await signatures.read(result.data.card.link, queryable.store);
    expect(signature.signedIdentity.link).toBe(alice.link);
    expect((await readObject(queryable.store, signature.object, cardSchema)).data).toEqual({
      name: "Alice",
      mailbox: request.mailbox,
      at: 2_000,
    });
  });

  it("signs by the current version of the identity, asked with an earlier one", async () => {
    const laterAlice = await publish(aliceKey.signer, { prior: alice, at: 500 });
    const queryable = await aliceQueryable(laterAlice, mailbox);
    const { result } = await perform(tasksOver(queryable), makeCard, request);
    expect((await signatures.read(result.data.card.link, queryable.store)).signedIdentity.link).toBe(laterAlice.link);
  });

  it("commits the Signature and a Written Object of it at the time of the reading, and nothing else", async () => {
    const queryable = await aliceQueryable(mailbox);
    const recordedBefore = await recordedStatementsIn(queryable);
    const { result, commits } = await perform(tasksOver(queryable, 2_000), makeCard, request);
    const [first, ...statements] = commits;
    expect(first).toBe(result.data.card.link);
    expect(statements).toHaveLength(1);
    expect(await recordedStatementsIn(queryable)).toEqual(expect.arrayContaining([...recordedBefore, ...statements]));
    const [statement] = statements;
    assert.exists(statement);
    const writtenObject = await readObjectNaming(queryable.store, statement, writtenObjectSchema);
    expect(writtenObject?.data).toEqual({ object: result.data.card, at: 2_000 });
  });

  it("gives a Signature whose earliest arrival is at the time of the reading", async () => {
    const queryable = await aliceQueryable(mailbox);
    const { result } = await perform(tasksOver(queryable, 2_000), makeCard, request);
    const arrivals = earliestArrivals.rowsWhere("object", new LinkValue(result.data.card.link));
    const times: number[] = [];
    for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsOf(arrivals))
      times.push(data.at);
    expect(times).toEqual([2_000]);
  });

  it.each([
    ["actor", { ...request, actor: new LinkValue(mailbox.link) }],
    ["mailbox", { ...request, mailbox: new LinkValue(alice.link) }],
  ])("fails for a link under %s to an object of another schema, and writes nothing", async (_, misfit) => {
    const queryable = await aliceQueryable(mailbox);
    const revision = await revisionOf(queryable);
    // @ts-expect-error the links of a request say what each is to, and one of these is to something else
    await expect(perform(tasksOver(queryable), makeCard, misfit)).rejects.toThrow();
    expect(await revisionOf(queryable)).toBe(revision);
  });

  it("fails for a mailbox the store does not hold, and writes nothing", async () => {
    const queryable = await aliceQueryable();
    const revision = await revisionOf(queryable);
    await expect(perform(tasksOver(queryable), makeCard, request)).rejects.toThrow(mailbox.link);
    expect(await revisionOf(queryable)).toBe(revision);
  });

  it("gives another Signature by the actor at a mailbox that a card the store made of the actor names", async () => {
    const queryable = await aliceQueryable(mailbox);
    const first = (await perform(tasksOver(queryable), makeCard, request)).result.data.card.link;
    const { result } = await perform(tasksOver(queryable), makeCard, { ...request, name: "Alice at home" });
    expect(result.data.card.link).not.toBe(first);
  });

  it("fails for a mailbox that a card the store made of another identity names, and writes nothing", async () => {
    const queryable = await aliceQueryable(bob, mailbox);
    await recordSecretKey(queryable.store, bobKey);
    await perform(tasksOver(queryable), makeCard, { ...request, actor: new LinkValue(bob.link), name: "Bob" });
    const revision = await revisionOf(queryable);
    await expect(perform(tasksOver(queryable), makeCard, request)).rejects.toThrow(bob.identity.identifier);
    expect(await revisionOf(queryable)).toBe(revision);
  });

  it("gives a Signature for one of two performed at once for two identities at one mailbox, and fails for the other", async () => {
    const queryable = await aliceQueryable(bob, mailbox);
    await recordSecretKey(queryable.store, bobKey);
    const tasks = tasksOver(queryable);
    const outcomes = await Promise.allSettled([
      perform(tasks, makeCard, request),
      perform(tasks, makeCard, { ...request, actor: new LinkValue(bob.link), name: "Bob" }),
    ]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await writtenCardsIn(queryable)).toHaveLength(1);
  });

  it("fails for an actor of whose keys the store records no Secret Key, and writes nothing", async () => {
    const queryable = await queryableHolding(alice, mailbox);
    const revision = await revisionOf(queryable);
    await expect(perform(tasksOver(queryable), makeCard, request)).rejects.toThrow(alice.link);
    expect(await revisionOf(queryable)).toBe(revision);
  });
});
