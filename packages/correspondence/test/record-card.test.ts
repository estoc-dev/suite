import { DataObject, encodeObject, Reference } from "@estoc/object";
import { perform } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { recordedStatementsIn } from "../../query/test/links-read.ts";
import { contactSchema, recordCard } from "../src/index.ts";
import { cardOf, mailboxNamed, publish, queryableHolding, secretKey, signatures, tasksOver } from "./fixtures.ts";

const { signer } = secretKey(1);
const alice = await publish(signer, { at: 0 });
const mailbox = mailboxNamed("alice");
const card = cardOf("Alice", mailbox);
const signature = await signatures.sign(card, signer, alice);
const request = encodeObject(recordCard.requestSchema, { card: Reference.fromBlob(signature.object) });

describe("Record Card", () => {
  it("records a Contact of the Signature of the card, and commits nothing else", async () => {
    const queryable = await queryableHolding(signature);
    const { result, commits } = await perform(tasksOver(queryable), recordCard, request);
    expect(
      new DataObject(await (await queryable.store.snapshot()).readObject(result.data.contact.link), contactSchema).data,
    ).toEqual(request.data);
    expect(commits).toEqual([result.data.contact.link]);
    expect(await recordedStatementsIn(queryable)).toEqual(commits);
  });

  it("records one Contact of a card it is asked to record twice", async () => {
    const queryable = await queryableHolding(signature);
    await perform(tasksOver(queryable), recordCard, request);
    const { result } = await perform(tasksOver(queryable), recordCard, request);
    expect(await recordedStatementsIn(queryable)).toEqual([result.data.contact.link]);
  });

  it("fails for a Signature the store does not hold, and records nothing", async () => {
    const queryable = await queryableHolding(alice, card);
    await expect(perform(tasksOver(queryable), recordCard, request)).rejects.toThrow(signature.link);
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });

  it("fails for a link to an object that is not a Signature, and records nothing", async () => {
    const queryable = await queryableHolding(alice, card);
    const { requestSchema } = recordCard;
    const misfitRequest = encodeObject(requestSchema, requestSchema.validate({ card: Reference.fromBlob(card) }));
    await expect(perform(tasksOver(queryable), recordCard, misfitRequest)).rejects.toThrow("the object is written to");
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });
});
