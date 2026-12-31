import { DataObject, encodeObject, objectFitting } from "@estoc/object";
import { arrivals, QueryableSnapshot } from "@estoc/query";
import { writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { linksOf } from "../../task/test/hosts.ts";
import { cardSchema, makeCard } from "../src/index.ts";
import {
  type HeldObject,
  hostOver,
  mailboxNamed,
  publish,
  queryableHolding,
  readHeadName,
  recordSecretKey,
  secretKey,
  signatures,
} from "./fixtures.ts";

const aliceKey = secretKey(1);
const alice = await publish(aliceKey.signer, { at: 0 });
const mailbox = mailboxNamed("alice");
const requestData = { actor: alice.object, name: "Alice", mailbox };
const request = encodeObject(makeCard.requestSchema, requestData);

async function aliceQueryable(...heldObjects: readonly HeldObject[]) {
  const queryable = await queryableHolding(alice, ...heldObjects);
  await recordSecretKey(queryable.store, aliceKey);
  return queryable;
}

describe("Make Card", () => {
  it("gives a Signature by the actor over a Card of the name and the mailbox it is asked for, at the time that the clock gives", async () => {
    const queryable = await aliceQueryable(mailbox);
    const { result } = await hostOver(queryable, 2_000).perform(makeCard, request);
    const signature = await signatures.read(await (await queryable.store.readHead()).readObject(result.data.card.link));
    expect(signature.signedIdentity.link).toBe(alice.link);
    expect(
      new DataObject(await (await queryable.store.readHead()).readObject(signature.signedObject), cardSchema).data,
    ).toEqual({
      name: "Alice",
      mailbox: request.data.mailbox,
      at: 2_000,
    });
  });

  it("signs by the version of the identity it is asked with, where the store holds a later one", async () => {
    const laterAlice = await publish(aliceKey.signer, { prior: alice, at: 500 });
    const queryable = await aliceQueryable(laterAlice, mailbox);
    const { result } = await hostOver(queryable).perform(makeCard, request);
    expect(
      (await signatures.read(await (await queryable.store.readHead()).readObject(result.data.card.link))).signedIdentity
        .link,
    ).toBe(alice.link);
  });

  it("signs by a version of the identity that the store does not hold, which the store holds once the card is written", async () => {
    const laterAlice = await publish(aliceKey.signer, { prior: alice, at: 500 });
    const queryable = await aliceQueryable(mailbox);
    const { result } = await hostOver(queryable).perform(
      makeCard,
      encodeObject(makeCard.requestSchema, { ...requestData, actor: laterAlice.object }),
    );
    const snapshot = await queryable.store.readHead();
    expect((await signatures.read(await snapshot.readObject(result.data.card.link))).signedIdentity.link).toBe(
      laterAlice.link,
    );
    expect(await queryable.store.get(laterAlice.link)).toMatchObject({ bytes: laterAlice.object.bytes });
  });

  it("commits a Written Object of the Signature at the time that the clock gives, and nothing else", async () => {
    const queryable = await aliceQueryable(mailbox);
    const rootLinksBefore = await readRootLinks(queryable);
    const { result, roots } = await hostOver(queryable, 2_000).perform(makeCard, request);
    const statements = linksOf(roots);
    expect(statements).toHaveLength(1);
    expect(await readRootLinks(queryable)).toEqual(expect.arrayContaining([...rootLinksBefore, ...statements]));
    const [statement] = statements;
    assert.exists(statement);
    const writtenObject = await objectFitting(
      await (await queryable.store.readHead()).readObject(statement),
      writtenObjectSchema,
    );
    expect(writtenObject?.data).toEqual({ object: result.data.card, at: 2_000 });
  });

  it("gives a Signature that arrives at the time that the clock gives", async () => {
    const queryable = await aliceQueryable(mailbox);
    const { result } = await hostOver(queryable, 2_000).perform(makeCard, request);
    const arrivalsOfCard = arrivals.rowsWhere("object", result.data.card.link);
    const snapshot = new QueryableSnapshot(queryable, await queryable.store.readHead());
    const times: number[] = [];
    for (const { data } of await readRows(snapshot, arrivalsOfCard)) times.push(data.at);
    expect(times).toEqual([2_000]);
  });

  it.each([
    ["actor", { actor: mailbox }],
    ["mailbox", { mailbox: alice.object }],
  ])("fails for a link under %s to an object of another schema, and writes nothing", async (_, misfit) => {
    const queryable = await aliceQueryable(mailbox);
    const headName = await readHeadName(queryable);
    const misfitRequest = encodeObjectLinkingAnywhere(makeCard.requestSchema, { ...requestData, ...misfit });
    await expect(hostOver(queryable).perform(makeCard, misfitRequest)).rejects.toThrow("the object is written to");
    expect(await readHeadName(queryable)).toBe(headName);
  });

  it("makes a card of a mailbox that the store does not hold, which the store holds once the card is written", async () => {
    const queryable = await aliceQueryable();
    expect(await queryable.store.get(mailbox.link)).toBeUndefined();
    await hostOver(queryable).perform(makeCard, request);
    expect(await queryable.store.get(mailbox.link)).toMatchObject({ bytes: mailbox.bytes });
  });

  it("fails for an actor of whose root the store records no Secret Key, and writes nothing", async () => {
    const queryable = await queryableHolding(alice, mailbox);
    const headName = await readHeadName(queryable);
    await expect(hostOver(queryable).perform(makeCard, request)).rejects.toThrow(
      `the store records no Secret Key of ${alice.identity.identifier}`,
    );
    expect(await readHeadName(queryable)).toBe(headName);
  });
});
