import { dispatchSchema, encodeDispatch, recordedDispatches } from "@estoc/mailbox";
import { type BlobAt, DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { QueryableSnapshot } from "@estoc/query";
import { describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { linksOf } from "../../task/test/hosts.ts";
import { sendMessageAgain } from "../src/index.ts";
import {
  type Correspondent,
  Correspondents,
  deliverDispatchesOf,
  giveCardOf,
  receiveWhatWaits,
  recordCardOf,
  writeMessageFrom,
  writeNote,
} from "./correspondents.ts";

type Dispatch = BlobAt<DataObject<typeof dispatchSchema>>;

const readDispatchRows = async ({ queryable }: Correspondent) =>
  Array.from(
    await new QueryableSnapshot(queryable, await queryable.store.readHead()).bind(recordedDispatches).readRoots(),
  );

async function aliceWithMessageToBob() {
  const correspondents = new Correspondents();
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  const { message } = await writeMessageFrom(alice, bob, await writeNote(alice, "hi Bob"));
  const [row] = await readDispatchRows(alice);
  if (row === undefined) throw new Error("the message was written with no Dispatch");
  const written: Dispatch = await row.readLinkedBlob(row.data.dispatch.link);
  return { correspondents, alice, bob, message, written };
}

const sendAgainFrom = async (from: Correspondent, after: Dispatch) => {
  const outcome = await from.host.perform(sendMessageAgain, encodeObject(sendMessageAgain.requestSchema, { after }));
  return { ...outcome, dispatch: await outcome.result.readLinkedBlob(outcome.result.data.dispatch.link) };
};

async function dispatchesOf(correspondent: Correspondent, ...order: readonly { readonly link: Link<unknown> }[]) {
  const rows = await readDispatchRows(correspondent);
  return order.map(({ link }) => {
    const data = rows.find((row) => row.data.dispatch.link === link)?.data;
    return [data?.bundle.link, data?.mailbox.link, data?.after?.link, data?.undeliveredKind];
  });
}

describe("Send Message Again", () => {
  it("commits a Dispatch of the message of the Dispatch that it is to follow, to the mailbox of the latest card of the one the message is to, and nothing else, and sends nothing", async () => {
    const { alice, bob, message, written } = await aliceWithMessageToBob();
    await deliverDispatchesOf(alice);
    bob.queue.take();
    const rootLinksBefore = await readRootLinks(alice.queryable);

    const { roots, dispatch } = await sendAgainFrom(alice, written);
    expect(linksOf(roots)).toEqual([dispatch.link]);
    expect(
      new DataObject(await (await alice.queryable.store.readHead()).readObject(dispatch.link), dispatchSchema).data,
    ).toEqual({
      bundle: new LinkValue(message.link),
      mailbox: new LinkValue(bob.mailbox.link),
      after: new LinkValue(written.link),
    });
    expect(await readRootLinks(alice.queryable)).toEqual([...rootLinksBefore, dispatch.link].sort());
    expect(bob.queue.take()).toEqual([]);
  });

  it("gives the same Dispatch each time that it is asked to follow one, and another to follow the one it gave", async () => {
    const { alice, written } = await aliceWithMessageToBob();

    const { dispatch } = await sendAgainFrom(alice, written);
    expect((await sendAgainFrom(alice, written)).dispatch.link).toBe(dispatch.link);
    expect((await sendAgainFrom(alice, dispatch)).dispatch.link).not.toBe(dispatch.link);
    expect(await readDispatchRows(alice)).toHaveLength(3);
  });

  it("gives a Dispatch that is delivered apart from the one it follows, which the store keeps as turned back", async () => {
    const { alice, bob, message, written } = await aliceWithMessageToBob();
    bob.queue.turnBack("later");
    await deliverDispatchesOf(alice);
    bob.queue.takeAgain();

    const { dispatch } = await sendAgainFrom(alice, written);
    await deliverDispatchesOf(alice);
    expect(await dispatchesOf(alice, written, dispatch)).toEqual([
      [message.link, bob.mailbox.link, undefined, "later"],
      [message.link, bob.mailbox.link, written.link, undefined],
    ]);
    await receiveWhatWaits(bob);
    expect(await bob.queryable.store.get(message.link)).toBeDefined();
  });

  it("names the mailbox of a card that the one the message is to gave after the message was written", async () => {
    const { correspondents, alice, bob, message, written } = await aliceWithMessageToBob();
    await recordCardOf(alice, bob);
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await giveCardOf(bobAtWork, alice);
    await receiveWhatWaits(alice);

    const { dispatch } = await sendAgainFrom(alice, written);
    expect(await dispatchesOf(alice, written, dispatch)).toEqual([
      [message.link, bob.mailbox.link, undefined, undefined],
      [message.link, bobAtWork.mailbox.link, written.link, undefined],
    ]);
  });

  it("fails for a Dispatch that the store does not record, and records nothing", async () => {
    const { alice, bob } = await aliceWithMessageToBob();
    const unrecorded = await encodeDispatch(bob.card, bob.mailbox);
    const rootLinksBefore = await readRootLinks(alice.queryable);

    await expect(sendAgainFrom(alice, unrecorded)).rejects.toThrow(
      `${unrecorded.link} is not a Dispatch that the store records of a message that it lists`,
    );
    expect(await readRootLinks(alice.queryable)).toEqual(rootLinksBefore);
  });

  it("fails for a Dispatch that the store records of what it does not list as a message, and records nothing", async () => {
    const { alice, bob } = await aliceWithMessageToBob();
    const ofCard = await encodeDispatch(bob.card, bob.mailbox);
    await alice.queryable.store.commit({ roots: [ofCard], at: 0 });
    const rootLinksBefore = await readRootLinks(alice.queryable);

    await expect(sendAgainFrom(alice, ofCard)).rejects.toThrow(
      `${ofCard.link} is not a Dispatch that the store records of a message that it lists`,
    );
    expect(await readRootLinks(alice.queryable)).toEqual(rootLinksBefore);
  });

  it("fails for a request whose after is not a Dispatch", async () => {
    const { alice } = await aliceWithMessageToBob();
    const note = await writeNote(alice, "no Dispatch");
    const request = encodeObjectLinkingAnywhere(sendMessageAgain.requestSchema, { after: note });
    await expect(alice.host.perform(sendMessageAgain, request)).rejects.toThrow(dispatchSchema.link);
  });

  it("says that its after takes a Dispatch", () => {
    expect(sendMessageAgain.targetSchemas).toEqual({ after: dispatchSchema });
  });
});
