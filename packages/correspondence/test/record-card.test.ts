import { LinkValue, readObject } from "@estoc/object";
import { perform } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { recordedStatementsIn } from "../../query/test/links-read.ts";
import { contactSchema, recordCard } from "../src/index.ts";
import {
  cardOf,
  heldWith,
  mailboxNamed,
  publish,
  queryableHolding,
  secretKey,
  signatures,
  tasksOver,
} from "./fixtures.ts";

const { signer } = secretKey(1);
const alice = await publish(signer, { at: 0 });
const mailbox = mailboxNamed("alice");
const card = cardOf("Alice", mailbox);
const signature = await signatures.sign(card, signer, alice);
const request = { card: new LinkValue(signature.link) };

describe("Record Card", () => {
  it("records a Contact of the Signature of the card, and commits nothing else", async () => {
    const queryable = await queryableHolding(heldWith(signature, card));
    const { result, commits } = await perform(tasksOver(queryable), recordCard, request);
    expect((await readObject(queryable.store, result.data.contact.link, contactSchema)).data).toEqual(request);
    expect(commits).toEqual([result.data.contact.link]);
    expect(await recordedStatementsIn(queryable)).toEqual(commits);
  });

  it("records one Contact of a card it is asked to record twice", async () => {
    const queryable = await queryableHolding(heldWith(signature, card));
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
    // @ts-expect-error the link of a request is to a Signature, and this one is to a Card
    await expect(perform(tasksOver(queryable), recordCard, { card: new LinkValue(card.link) })).rejects.toThrow();
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });
});
