import { setImmediate } from "node:timers/promises";
import { answerCalls, answerTo, Caller } from "@estoc/channel";
import { DataObject } from "@estoc/object";
import { heldBlobSchema } from "@estoc/query";
import { describe, expect, it } from "vitest";
import { growthCall } from "../src/calls.ts";
import { Client, Growth, listedAction, Runtime } from "../src/index.ts";
import {
  annotate,
  appListing,
  backendWithFailingRevisions,
  channelEnds,
  emptyQueryable,
  lateNote,
  note,
  noteSchema,
  queryableOfNote,
  readStoreObject,
  tellTime,
  writeThenFail,
} from "./fixtures.ts";

function toldGrowth(): { growth: Growth; tell(revision: number): Promise<unknown>; close(): void } {
  const [near, far] = channelEnds();
  const caller = new Caller(far);
  return {
    growth: new Growth(near),
    tell: (revision) => caller.call(growthCall, { revision }),
    close: () => far.close(),
  };
}

describe("the growth a page is told of", () => {
  it("gives the revision it was told, to one that asks past a lower one", async () => {
    const { growth, tell } = toldGrowth();
    await tell(4);
    expect(await growth.revisionPast(3)).toBe(4);
  });

  it("has one that asks past a revision wait until it is told a higher one", async () => {
    const { growth, tell } = toldGrowth();
    await tell(4);
    let passedRevision: number | undefined;
    const wait = growth.revisionPast(4).then((revision) => {
      passedRevision = revision;
    });
    await tell(4);
    await setImmediate();
    expect(passedRevision).toBeUndefined();
    await tell(6);
    await wait;
    expect(passedRevision).toBe(6);
  });

  it("has one that asks before it was told anything wait, whatever revision it asks past", async () => {
    const { growth, tell } = toldGrowth();
    const wait = growth.revisionPast(-1);
    await tell(4);
    expect(await wait).toBe(4);
  });

  it("gives the highest revision it was told, though it was told a lower one since", async () => {
    const { growth, tell } = toldGrowth();
    await tell(6);
    await tell(4);
    expect(await growth.revisionPast(4)).toBe(6);
  });

  it("fails one that waits when its channel closes, and one that asks after past what it was told", async () => {
    const { growth, tell, close } = toldGrowth();
    await tell(4);
    const wait = growth.revisionPast(4);
    close();
    await expect(wait).rejects.toThrow("the channel closed before the store grew");
    await expect(growth.revisionPast(4)).rejects.toThrow("the channel closed before the store grew");
    expect(await growth.revisionPast(3)).toBe(4);
  });
});

function pageOf(runtime: Runtime): { client: Client; growth: Growth; isDoneTelling: Promise<void> } {
  const [callsPageEnd, callsRuntimeEnd] = channelEnds();
  const [growthPageEnd, growthRuntimeEnd] = channelEnds();
  runtime.serve(callsRuntimeEnd);
  return {
    client: new Client(callsPageEnd),
    growth: new Growth(growthPageEnd),
    isDoneTelling: runtime.tellOfGrowth(growthRuntimeEnd),
  };
}

function revisionsToldBy(runtime: Runtime): readonly number[] {
  const [pageEnd, runtimeEnd] = channelEnds();
  const revisions: number[] = [];
  answerCalls(pageEnd, [
    answerTo(growthCall, async ({ data: { revision } }) => {
      revisions.push(revision);
      return {};
    }),
  ]);
  runtime.tellOfGrowth(runtimeEnd);
  return revisions;
}

const revisionOf = async (client: Client) => (await client.snapshot()).revision;

describe("a runtime", () => {
  it("tells a page that joins the revision the store is at", async () => {
    const { client, growth } = pageOf(new Runtime(await queryableOfNote(), appListing()));
    expect(await growth.revisionPast(0)).toBe(await revisionOf(client));
  });

  it("tells each page the revision of the store once an action that another had performed wrote", async () => {
    const runtime = new Runtime(await queryableOfNote(), appListing([], [listedAction(annotate)]));
    const [writer, reader] = [pageOf(runtime), pageOf(runtime)];
    const readRevision = await revisionOf(reader.client);
    const growth = reader.growth.revisionPast(readRevision);

    const { result } = await writer.client.perform(annotate, { note, text: "seen" });
    const grownRevision = await growth;
    expect(grownRevision).toBe(readRevision + 1);
    expect(await writer.growth.revisionPast(readRevision)).toBe(grownRevision);
    const blobsAt = async (revision: number) => {
      const { rows } = await reader.client.snapshotAt(revision).page("Blobs", 0, 20);
      return rows.map((row) => new DataObject(row, heldBlobSchema).data.blob);
    };
    expect(await blobsAt(readRevision)).not.toContainEqual(result.data.annotation);
    expect(await blobsAt(grownRevision)).toContainEqual(result.data.annotation);
    expect((await readStoreObject(reader.client, result.data.annotation.link, noteSchema)).data.text).toBe("seen");
  });

  it("tells a page the revision of the store once an action wrote and then failed", async () => {
    const runtime = new Runtime(emptyQueryable(), appListing([], [listedAction(writeThenFail)]));
    const { client, growth } = pageOf(runtime);
    const growthPastNone = growth.revisionPast(0);
    await expect(client.perform(writeThenFail, {})).rejects.toThrow("the action failed after it wrote");
    expect(await growthPastNone).toBe(await revisionOf(client));
    expect((await client.readBlob(lateNote.link)).bytes).toEqual(lateNote.bytes);
  });

  it("tells a page the revision of the store once a batch is committed to the store and not by an action", async () => {
    const queryable = await queryableOfNote();
    const { client, growth } = pageOf(new Runtime(queryable, appListing()));
    const readRevision = await growth.revisionPast(0);
    await queryable.store.commit({ roots: [lateNote] });
    expect(await growth.revisionPast(readRevision)).toBe(readRevision + 1);
    expect((await client.readBlob(lateNote.link)).bytes).toEqual(lateNote.bytes);
  });

  it("tells a page as it joins and as an action writes, and not as one that wrote nothing answers", async () => {
    const actions = [listedAction(tellTime.boundTo({ clock: () => 9_000 })), listedAction(annotate)];
    const runtime = new Runtime(await queryableOfNote(), appListing([], actions));
    const { client } = pageOf(runtime);
    const readRevision = await revisionOf(client);
    const toldRevisions = revisionsToldBy(runtime);
    await client.perform(tellTime, {});
    await client.perform(annotate, { note, text: "seen" });
    await expect.poll(() => toldRevisions).toEqual([readRevision, readRevision + 1]);
  });

  it("closes the channel to a page that joins where the revision is not read, and tells the others once it is", async () => {
    const { backend, failRevisions, mendRevisions } = backendWithFailingRevisions();
    const runtime = new Runtime(await queryableOfNote(backend), appListing([], [listedAction(annotate)]));
    failRevisions();
    const untold = pageOf(runtime);
    await expect(untold.growth.revisionPast(0)).rejects.toThrow("the channel closed before the store grew");
    await untold.isDoneTelling;
    mendRevisions();

    const { client, growth } = pageOf(runtime);
    const readRevision = await growth.revisionPast(0);
    await client.perform(annotate, { note, text: "seen" });
    expect(await growth.revisionPast(readRevision)).toBe(readRevision + 1);
  });

  it("is done telling a page once the channel to it closes, and performs for the others", async () => {
    const runtime = new Runtime(await queryableOfNote(), appListing([], [listedAction(annotate)]));
    const [pageEnd, runtimeEnd] = channelEnds();
    const isDoneTelling = runtime.tellOfGrowth(runtimeEnd);
    const growth = new Growth(pageEnd);
    const readRevision = await growth.revisionPast(0);
    pageEnd.close();
    await isDoneTelling;

    const page = pageOf(runtime);
    await page.client.perform(annotate, { note, text: "seen" });
    expect(await page.growth.revisionPast(readRevision)).toBe(readRevision + 1);
  });
});
