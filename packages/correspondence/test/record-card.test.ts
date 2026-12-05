import { LinkValue, readObject } from "@estoc/object";
import { perform } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { contactSchema, recordCard } from "../src/index.ts";
import {
  cardOf,
  heldWith,
  mailboxNamed,
  publish,
  recordedIn,
  secretKey,
  signatures,
  storeHolding,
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
    const store = await storeHolding(heldWith(signature, card));
    const { result, commits } = await perform(tasksOver(store), recordCard, request);
    expect((await readObject(store, result.data.contact.link, contactSchema)).data).toEqual(request);
    expect(commits).toEqual([result.data.contact.link]);
    expect(await recordedIn(store)).toEqual(commits);
  });

  it("records one Contact of a card it is asked to record twice", async () => {
    const store = await storeHolding(heldWith(signature, card));
    await perform(tasksOver(store), recordCard, request);
    const { result } = await perform(tasksOver(store), recordCard, request);
    expect(await recordedIn(store)).toEqual([result.data.contact.link]);
  });

  it("fails for a Signature the store does not hold, and records nothing", async () => {
    const store = await storeHolding(alice, card);
    await expect(perform(tasksOver(store), recordCard, request)).rejects.toThrow(signature.link);
    expect(await recordedIn(store)).toEqual([]);
  });

  it("fails for a link to an object that is not a Signature, and records nothing", async () => {
    const store = await storeHolding(alice, card);
    // @ts-expect-error the link of a request is to a Signature, and this one is to a Card
    await expect(perform(tasksOver(store), recordCard, { card: new LinkValue(card.link) })).rejects.toThrow();
    expect(await recordedIn(store)).toEqual([]);
  });
});
