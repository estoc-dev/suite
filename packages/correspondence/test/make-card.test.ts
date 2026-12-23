import { DataObject, encodeObject, objectFitting, Reference } from "@estoc/object";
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
} from "./fixtures.ts";

const aliceKey = secretKey(1);
const alice = await publish(aliceKey.signer, { at: 0 });
const mailbox = mailboxNamed("alice");
const request = encodeObject(makeCard.requestSchema, {
  actor: Reference.fromBlob(alice.object),
  name: "Alice",
  mailbox: Reference.fromBlob(mailbox),
});

async function aliceQueryable(...held: readonly HeldObject[]) {
  const queryable = await queryableHolding(alice, ...held);
  await recordSecretKey(queryable.store, aliceKey);
  return queryable;
}

describe("Make Card", () => {
  it("gives a Signature by the actor over a Card of the name and the mailbox it is asked for, at the time of the reading", async () => {
    const queryable = await aliceQueryable(mailbox);
    const { result } = await perform(tasksOver(queryable, 2_000), makeCard, request);
    const signature = await signatures.read(
      await (await queryable.store.snapshot()).readObject(result.data.card.link),
      await queryable.store.snapshot(),
    );
    expect(signature.signedIdentity.link).toBe(alice.link);
    expect(
      new DataObject(await (await queryable.store.snapshot()).readObject(signature.signedObject), cardSchema).data,
    ).toEqual({
      name: "Alice",
      mailbox: request.data.mailbox,
      at: 2_000,
    });
  });

  it("signs by the current version of the identity, asked with an earlier one", async () => {
    const laterAlice = await publish(aliceKey.signer, { prior: alice, at: 500 });
    const queryable = await aliceQueryable(laterAlice, mailbox);
    const { result } = await perform(tasksOver(queryable), makeCard, request);
    expect(
      (
        await signatures.read(
          await (await queryable.store.snapshot()).readObject(result.data.card.link),
          await queryable.store.snapshot(),
        )
      ).signedIdentity.link,
    ).toBe(laterAlice.link);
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
    const writtenObject = await objectFitting(
      await (await queryable.store.snapshot()).readObject(statement),
      writtenObjectSchema,
    );
    expect(writtenObject?.data).toEqual({ object: result.data.card, at: 2_000 });
  });

  it("gives a Signature whose earliest arrival is at the time of the reading", async () => {
    const queryable = await aliceQueryable(mailbox);
    const { result } = await perform(tasksOver(queryable, 2_000), makeCard, request);
    const arrivals = earliestArrivals.rowsWhere("object", result.data.card.link);
    const times: number[] = [];
    for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsOf(arrivals))
      times.push(data.at);
    expect(times).toEqual([2_000]);
  });

  it.each([
    ["actor", { actor: Reference.fromBlob(mailbox) }],
    ["mailbox", { mailbox: Reference.fromBlob(alice.object) }],
  ])("fails for a link under %s to an object of another schema, and writes nothing", async (_, misfit) => {
    const queryable = await aliceQueryable(mailbox);
    const revision = await revisionOf(queryable);
    const { requestSchema } = makeCard;
    const misfitRequest = encodeObject(requestSchema, requestSchema.validate({ ...request.data, ...misfit }));
    await expect(perform(tasksOver(queryable), makeCard, misfitRequest)).rejects.toThrow("the object is written to");
    expect(await revisionOf(queryable)).toBe(revision);
  });

  it("fails for a mailbox the store does not hold, and writes nothing", async () => {
    const queryable = await aliceQueryable();
    const revision = await revisionOf(queryable);
    await expect(perform(tasksOver(queryable), makeCard, request)).rejects.toThrow(mailbox.link);
    expect(await revisionOf(queryable)).toBe(revision);
  });

  it("fails for an actor of whose keys the store records no Secret Key, and writes nothing", async () => {
    const queryable = await queryableHolding(alice, mailbox);
    const revision = await revisionOf(queryable);
    await expect(perform(tasksOver(queryable), makeCard, request)).rejects.toThrow(alice.link);
    expect(await revisionOf(queryable)).toBe(revision);
  });
});
