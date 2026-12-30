import { DataObject, encodeObject, objectFitting } from "@estoc/object";
import { writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { linksOf } from "../../task/test/hosts.ts";
import { contactSchema, recordCard } from "../src/index.ts";
import { cardOf, hostOver, mailboxNamed, publish, queryableHolding, secretKey, signatures } from "./fixtures.ts";

const { signer } = secretKey(1);
const alice = await publish(signer, { at: 0 });
const mailbox = mailboxNamed("alice");
const card = cardOf("Alice", mailbox);
const signature = await signatures.sign(card, signer, alice);
const request = encodeObject(recordCard.requestSchema, { card: signature.object });

describe("Record Card", () => {
  it("records a Contact of the Signature of the card, and commits nothing else but a Written Object of it at the time that the clock gives", async () => {
    const queryable = await queryableHolding(signature);
    const { result, roots } = await hostOver(queryable, 2_000).perform(recordCard, request);
    const head = await queryable.store.readHead();
    expect(new DataObject(await head.readObject(result.data.contact.link), contactSchema).data).toEqual(request.data);
    const [contact, statement, ...others] = linksOf(roots);
    assert.exists(statement);
    expect([contact, others]).toEqual([result.data.contact.link, []]);
    expect((await objectFitting(await head.readObject(statement), writtenObjectSchema))?.data).toEqual({
      object: result.data.contact,
      at: 2_000,
    });
    expect(await readRootLinks(queryable)).toEqual([signature.link, ...linksOf(roots)].sort());
  });

  it("records the same Contact of a card it is asked to record twice, with a Written Object of each time", async () => {
    const queryable = await queryableHolding(signature);
    const first = await hostOver(queryable, 1_000).perform(recordCard, request);
    const second = await hostOver(queryable, 2_000).perform(recordCard, request);
    expect(second.result.data.contact.link).toBe(first.result.data.contact.link);
    const recorded = new Set([...linksOf(first.roots), ...linksOf(second.roots)]);
    expect(recorded.size).toBe(3);
    expect(await readRootLinks(queryable)).toEqual([signature.link, ...recorded].sort());
  });

  it("records a Signature that the store does not hold, which the store holds once the contact is recorded", async () => {
    const queryable = await queryableHolding(alice, card);
    expect(await queryable.store.get(signature.link)).toBeUndefined();
    const { result } = await hostOver(queryable).perform(recordCard, request);
    expect(await readRootLinks(queryable)).toContain(result.data.contact.link);
    expect(await queryable.store.get(signature.link)).toMatchObject({ bytes: signature.object.bytes });
  });

  it("fails for a link to an object that is not a Signature, and records nothing", async () => {
    const queryable = await queryableHolding(alice, card);
    const rootLinksBefore = await readRootLinks(queryable);
    const misfitRequest = encodeObjectLinkingAnywhere(recordCard.requestSchema, { card });
    await expect(hostOver(queryable).perform(recordCard, misfitRequest)).rejects.toThrow("the object is written to");
    expect(await readRootLinks(queryable)).toEqual(rootLinksBefore);
  });
});
