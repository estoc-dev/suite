import { LinkValue, readObject } from "@estoc/object";
import { perform } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { cardSchema, makeCard } from "../src/index.ts";
import { blobCountOf, mailboxNamed, publish, recordedIn, signer, storeHolding, tasksOver } from "./fixtures.ts";

const alice = await publish(signer(1), { at: 0 });
const mailbox = mailboxNamed("alice");
const request = { signedIdentity: new LinkValue(alice.link), mailbox: new LinkValue(mailbox.link) };

describe("Make Card", () => {
  it("gives a Card of the Signed Identity and the mailbox it is asked for", async () => {
    const store = await storeHolding(alice, mailbox);
    const { result } = await perform(tasksOver(store), makeCard, request);
    expect((await readObject(store, result.data.card.link, cardSchema)).data).toEqual(request);
  });

  it("commits the Card and records nothing", async () => {
    const store = await storeHolding(alice, mailbox);
    const { result, commits } = await perform(tasksOver(store), makeCard, request);
    expect(commits).toEqual([result.data.card.link]);
    expect(await recordedIn(store)).toEqual([]);
  });

  it.each([
    ["signedIdentity", { ...request, signedIdentity: new LinkValue(mailbox.link) }],
    ["mailbox", { ...request, mailbox: new LinkValue(alice.link) }],
  ])("fails for a link under %s to an object of another schema, and writes nothing", async (_, misfit) => {
    const store = await storeHolding(alice, mailbox);
    const blobCount = await blobCountOf(store);
    // @ts-expect-error the links of a request say what each is to, and one of these is to something else
    await expect(perform(tasksOver(store), makeCard, misfit)).rejects.toThrow();
    expect(await blobCountOf(store)).toBe(blobCount);
  });

  it("fails for a mailbox the store does not hold, and writes nothing", async () => {
    const store = await storeHolding(alice);
    await expect(perform(tasksOver(store), makeCard, request)).rejects.toThrow(mailbox.link);
    expect(await recordedIn(store)).toEqual([]);
  });
});
