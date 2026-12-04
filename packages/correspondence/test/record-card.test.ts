import { blobsOf, encodeObject, LinkValue, readObject } from "@estoc/object";
import { perform } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { cardSchema, contactSchema, recordCard } from "../src/index.ts";
import { mailboxNamed, publish, recordedIn, signer, storeHolding, tasksOver } from "./fixtures.ts";

const alice = await publish(signer(1), { at: 0 });
const mailbox = mailboxNamed("alice");
const card = encodeObject(cardSchema, {
  signedIdentity: new LinkValue(alice.link),
  mailbox: new LinkValue(mailbox.link),
});
const heldCard = { link: card.link, blobs: [...blobsOf(card), ...alice.blobs, ...mailbox.blobs] };
const request = { card: new LinkValue(card.link) };

describe("Record Card", () => {
  it("records a Contact of the card, and commits nothing else", async () => {
    const store = await storeHolding(heldCard);
    const { result, commits } = await perform(tasksOver(store), recordCard, request);
    expect((await readObject(store, result.data.contact.link, contactSchema)).data).toEqual(request);
    expect(commits).toEqual([result.data.contact.link]);
    expect(await recordedIn(store)).toEqual(commits);
  });

  it("records one Contact of a card it is asked to record twice", async () => {
    const store = await storeHolding(heldCard);
    await perform(tasksOver(store), recordCard, request);
    const { result } = await perform(tasksOver(store), recordCard, request);
    expect(await recordedIn(store)).toEqual([result.data.contact.link]);
  });

  it("fails for a card the store does not hold, and records nothing", async () => {
    const store = await storeHolding(alice, mailbox);
    await expect(perform(tasksOver(store), recordCard, request)).rejects.toThrow(card.link);
    expect(await recordedIn(store)).toEqual([]);
  });

  it("fails for a link to an object that is not a Card, and records nothing", async () => {
    const store = await storeHolding(alice, mailbox);
    // @ts-expect-error the link of a request is to a Card, and this one is to a Mailbox
    await expect(perform(tasksOver(store), recordCard, { card: new LinkValue(mailbox.link) })).rejects.toThrow();
    expect(await recordedIn(store)).toEqual([]);
  });
});
