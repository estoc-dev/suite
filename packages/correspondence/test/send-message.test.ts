import { signatureSchema } from "@estoc/identity";
import { dispatchSchema, recordedDispatches } from "@estoc/mailbox";
import { DataObject, encodeObject, LinkValue } from "@estoc/object";
import { ascending, QueryableSnapshot } from "@estoc/query";
import { describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { linksOf } from "../../task/test/hosts.ts";
import { sendMessage } from "../src/index.ts";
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

async function aliceWithMessageToBob() {
  const correspondents = new Correspondents();
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  const { message } = await writeMessageFrom(alice, bob, await writeNote(alice, "hi Bob"));
  return { correspondents, alice, bob, message };
}

const sendFrom = (from: Correspondent, message: Parameters<typeof encodeObject<typeof sendMessage.requestSchema>>[1]) =>
  from.host.perform(sendMessage, encodeObject(sendMessage.requestSchema, message));

async function dispatchesOf({ queryable }: Correspondent) {
  const rows = await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
    recordedDispatches.orderedBy(ascending("at")),
  );
  return Array.from(rows, ({ data }) => [data.bundle.link, data.mailbox.link, data.undeliveredKind]);
}

describe("Send Message", () => {
  it("commits a Dispatch of the message to the mailbox of the latest card of the one it is to, at the time that the clock gives, and nothing else, and sends nothing", async () => {
    const { alice, bob, message } = await aliceWithMessageToBob();
    await deliverDispatchesOf(alice);
    bob.queue.take();
    const rootLinksBefore = await readRootLinks(alice.queryable);

    const { result, roots } = await sendFrom(alice, { message });
    expect(linksOf(roots)).toEqual([result.data.dispatch.link]);
    const dispatch = new DataObject(
      await (await alice.queryable.store.readHead()).readObject(result.data.dispatch.link),
      dispatchSchema,
    );
    expect(dispatch.data).toMatchObject({
      bundle: new LinkValue(message.link),
      mailbox: new LinkValue(bob.mailbox.link),
    });
    expect(await readRootLinks(alice.queryable)).toEqual([...rootLinksBefore, dispatch.link].sort());
    expect(bob.queue.take()).toEqual([]);
  });

  it("gives a Dispatch of another time than the one that the message was written with, which is delivered apart from that one", async () => {
    const { alice, bob, message } = await aliceWithMessageToBob();
    bob.queue.turnBack("later");
    await deliverDispatchesOf(alice);
    bob.queue.takeAgain();

    await sendFrom(alice, { message });
    await deliverDispatchesOf(alice);
    expect(await dispatchesOf(alice)).toEqual([
      [message.link, bob.mailbox.link, "later"],
      [message.link, bob.mailbox.link, undefined],
    ]);
    await receiveWhatWaits(bob);
    expect(await bob.queryable.store.get(message.link)).toBeDefined();
  });

  it("names the mailbox of a card that the one it is to gave after the message was written", async () => {
    const { correspondents, alice, bob, message } = await aliceWithMessageToBob();
    await recordCardOf(alice, bob);
    const bobAtWork = await correspondents.makeCardFor(bob, "Bob at work");
    await giveCardOf(bobAtWork, alice);
    await receiveWhatWaits(alice);

    await sendFrom(alice, { message });
    expect(await dispatchesOf(alice)).toEqual([
      [message.link, bob.mailbox.link, undefined],
      [message.link, bobAtWork.mailbox.link, undefined],
    ]);
  });

  it("fails for a Signature that the store does not list as a message, and records nothing", async () => {
    const { alice, bob } = await aliceWithMessageToBob();
    const rootLinksBefore = await readRootLinks(alice.queryable);

    await expect(sendFrom(alice, { message: bob.card })).rejects.toThrow(
      `${bob.card.link} is not a message that the store lists`,
    );
    expect(await readRootLinks(alice.queryable)).toEqual(rootLinksBefore);
  });

  it("fails for a request whose message is not a Signature", async () => {
    const { alice } = await aliceWithMessageToBob();
    const note = await writeNote(alice, "no message");
    const request = encodeObjectLinkingAnywhere(sendMessage.requestSchema, { message: note });
    await expect(alice.host.perform(sendMessage, request)).rejects.toThrow(signatureSchema.link);
  });

  it("says that its message takes a Signature", () => {
    expect(sendMessage.targetSchemas).toEqual({ message: signatureSchema });
  });
});
