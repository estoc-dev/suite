import { DataObject, encodeObject } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { contactSchema, recordCard } from "../src/index.ts";
import { cardOf, mailboxNamed, publish, queryableHolding, secretKey, signatures, tasksOver } from "./fixtures.ts";

const { signer } = secretKey(1);
const alice = await publish(signer, { at: 0 });
const mailbox = mailboxNamed("alice");
const card = cardOf("Alice", mailbox);
const signature = await signatures.sign(card, signer, alice);
const request = encodeObject(recordCard.requestSchema, { card: signature.object });

describe("Record Card", () => {
  it("records a Contact of the Signature of the card, and commits nothing else", async () => {
    const queryable = await queryableHolding(signature);
    const { result, commits } = await recordCard.perform(tasksOver(queryable), request);
    expect(
      new DataObject(await (await queryable.store.snapshot()).readObject(result.data.contact.link), contactSchema).data,
    ).toEqual(request.data);
    expect(commits).toEqual([result.data.contact.link]);
    expect(await readRootLinks(queryable)).toEqual([signature.link, ...commits].sort());
  });

  it("records one Contact of a card it is asked to record twice", async () => {
    const queryable = await queryableHolding(signature);
    await recordCard.perform(tasksOver(queryable), request);
    const { result } = await recordCard.perform(tasksOver(queryable), request);
    expect(await readRootLinks(queryable)).toEqual([signature.link, result.data.contact.link].sort());
  });

  it("fails for a Signature the store does not hold, and records nothing", async () => {
    const queryable = await queryableHolding(alice, card);
    const rootLinksBefore = await readRootLinks(queryable);
    await expect(recordCard.perform(tasksOver(queryable), request)).rejects.toThrow(signature.link);
    expect(await readRootLinks(queryable)).toEqual(rootLinksBefore);
  });

  it("fails for a link to an object that is not a Signature, and records nothing", async () => {
    const queryable = await queryableHolding(alice, card);
    const rootLinksBefore = await readRootLinks(queryable);
    const misfitRequest = encodeObjectLinkingAnywhere(recordCard.requestSchema, { card });
    await expect(recordCard.perform(tasksOver(queryable), misfitRequest)).rejects.toThrow("the object is written to");
    expect(await readRootLinks(queryable)).toEqual(rootLinksBefore);
  });
});
