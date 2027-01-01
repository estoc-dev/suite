import { DataObject, encodeObject } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { linksOf } from "../../task/test/hosts.ts";
import { contactSchema, recordCard } from "../src/index.ts";
import { cardOf, hostOver, mailboxNamed, ownIdentity, queryableHolding, signatures } from "./fixtures.ts";

const { secretKey } = ownIdentity(1);
const mailbox = mailboxNamed("alice");
const card = cardOf("Alice", mailbox);
const signature = await signatures.sign(card, secretKey.signer);
const request = encodeObject(recordCard.requestSchema, { card: signature.object });

describe("Record Card", () => {
  it("records a Contact of the Signature of the card, and commits nothing else", async () => {
    const queryable = await queryableHolding(signature);
    const rootLinksBefore = await readRootLinks(queryable);
    const { result, roots } = await hostOver(queryable).perform(recordCard, request);
    expect(
      new DataObject(await (await queryable.store.readHead()).readObject(result.data.contact.link), contactSchema).data,
    ).toEqual(request.data);
    expect(linksOf(roots)).toEqual([result.data.contact.link]);
    expect(await readRootLinks(queryable)).toEqual([...rootLinksBefore, ...linksOf(roots)].sort());
  });

  it("records one Contact of a card it is asked to record twice", async () => {
    const queryable = await queryableHolding(signature);
    const rootLinksBefore = await readRootLinks(queryable);
    await hostOver(queryable).perform(recordCard, request);
    const { result } = await hostOver(queryable).perform(recordCard, request);
    expect(await readRootLinks(queryable)).toEqual([...rootLinksBefore, result.data.contact.link].sort());
  });

  it("records a Signature that the store does not hold, which the store holds once the contact is recorded", async () => {
    const queryable = await queryableHolding(card);
    expect(await queryable.store.get(signature.link)).toBeUndefined();
    const { result } = await hostOver(queryable).perform(recordCard, request);
    expect(await readRootLinks(queryable)).toContain(result.data.contact.link);
    expect(await queryable.store.get(signature.link)).toMatchObject({ bytes: signature.object.bytes });
  });

  it("fails for a link to an object that is not a Signature, and records nothing", async () => {
    const queryable = await queryableHolding(card);
    const rootLinksBefore = await readRootLinks(queryable);
    const misfitRequest = encodeObjectLinkingAnywhere(recordCard.requestSchema, { card });
    await expect(hostOver(queryable).perform(recordCard, misfitRequest)).rejects.toThrow("the object is written to");
    expect(await readRootLinks(queryable)).toEqual(rootLinksBefore);
  });
});
