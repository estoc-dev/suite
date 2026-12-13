import { setImmediate } from "node:timers/promises";
import { answerCalls, answerTo, Caller } from "@estoc/channel";
import { LinkValue, readObject } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { growthCall } from "../src/calls.ts";
import { Client, Growth, listedAction, Runtime } from "../src/index.ts";
import {
  annotate,
  appListing,
  backendWithFailingBlobCounts,
  channelEnds,
  emptyQueryable,
  lateNote,
  note,
  noteSchema,
  queryableOfNote,
  tellTime,
  writeThenFail,
} from "./fixtures.ts";

function toldGrowth(): { growth: Growth; tell(blobCount: number): Promise<unknown>; close(): void } {
  const [near, far] = channelEnds();
  const caller = new Caller(far);
  return {
    growth: new Growth(near),
    tell: (blobCount) => caller.call(growthCall, () => ({ blobCount })),
    close: () => far.close(),
  };
}

describe("the growth a page is told of", () => {
  it("gives the count of blobs it was told, to one that asks past a lower count", async () => {
    const { growth, tell } = toldGrowth();
    await tell(4);
    expect(await growth.blobCountPast(3)).toBe(4);
  });

  it("has one that asks past a count wait until it is told a higher one", async () => {
    const { growth, tell } = toldGrowth();
    await tell(4);
    let passedCount: number | undefined;
    const wait = growth.blobCountPast(4).then((blobCount) => {
      passedCount = blobCount;
    });
    await tell(4);
    await setImmediate();
    expect(passedCount).toBeUndefined();
    await tell(6);
    await wait;
    expect(passedCount).toBe(6);
  });

  it("has one that asks before it was told anything wait, whatever count it asks past", async () => {
    const { growth, tell } = toldGrowth();
    const wait = growth.blobCountPast(-1);
    await tell(4);
    expect(await wait).toBe(4);
  });

  it("gives the highest count it was told, though it was told a lower one since", async () => {
    const { growth, tell } = toldGrowth();
    await tell(6);
    await tell(4);
    expect(await growth.blobCountPast(4)).toBe(6);
  });

  it("fails one that waits when its channel closes, and one that asks after past what it was told", async () => {
    const { growth, tell, close } = toldGrowth();
    await tell(4);
    const wait = growth.blobCountPast(4);
    close();
    await expect(wait).rejects.toThrow("the channel closed before the store grew");
    await expect(growth.blobCountPast(4)).rejects.toThrow("the channel closed before the store grew");
    expect(await growth.blobCountPast(3)).toBe(4);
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

function countsToldBy(runtime: Runtime): readonly number[] {
  const [pageEnd, runtimeEnd] = channelEnds();
  const blobCounts: number[] = [];
  answerCalls(pageEnd, [
    answerTo(growthCall, async ({ blobCount }) => {
      blobCounts.push(blobCount);
      return {};
    }),
  ]);
  runtime.tellOfGrowth(runtimeEnd);
  return blobCounts;
}

const blobCountOf = async (client: Client) => (await client.page("Blobs", 0, 0)).blobCount;

describe("a runtime", () => {
  it("tells a page that joins the count of blobs the store holds", async () => {
    const { client, growth } = pageOf(new Runtime(await queryableOfNote(), appListing()));
    expect(await growth.blobCountPast(0)).toBe(await blobCountOf(client));
  });

  it("tells each page the count of blobs once an action that another had performed wrote", async () => {
    const runtime = new Runtime(await queryableOfNote(), appListing([], [listedAction(annotate)]));
    const [writer, reader] = [pageOf(runtime), pageOf(runtime)];
    const readCount = await blobCountOf(reader.client);
    const growth = reader.growth.blobCountPast(readCount);

    const { result } = await writer.client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    const grownCount = await growth;
    expect(grownCount).toBe(readCount + 1);
    expect(await writer.growth.blobCountPast(readCount)).toBe(grownCount);
    const blobs = await reader.client.page("Blobs", readCount, 1, grownCount);
    expect(blobs.rows).toHaveLength(1);
    expect((await readObject(reader.client, result.data.annotation.link, noteSchema)).data.text).toBe("seen");
  });

  it("tells a page the count of blobs once an action wrote and then failed", async () => {
    const runtime = new Runtime(emptyQueryable(), appListing([], [listedAction(writeThenFail)]));
    const { client, growth } = pageOf(runtime);
    const growthPastNone = growth.blobCountPast(0);
    await expect(client.perform(writeThenFail, {})).rejects.toThrow("the action failed after it wrote");
    expect(await growthPastNone).toBe(await blobCountOf(client));
    expect(await client.get(lateNote.link)).toMatchObject({ bytes: lateNote.bytes });
  });

  it("tells a page as it joins and as an action writes, and not as one that wrote nothing answers", async () => {
    const actions = [listedAction(tellTime, { clock: () => 9_000 }), listedAction(annotate)];
    const runtime = new Runtime(await queryableOfNote(), appListing([], actions));
    const { client } = pageOf(runtime);
    const readCount = await blobCountOf(client);
    const toldCounts = countsToldBy(runtime);
    await client.perform(tellTime, {});
    await client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    await expect.poll(() => toldCounts).toEqual([readCount, readCount + 1]);
  });

  it("closes the channel to a page that joins where the count of blobs is not read, and tells the others once it is", async () => {
    const { backend, failBlobCounts, mendBlobCounts } = backendWithFailingBlobCounts();
    const runtime = new Runtime(await queryableOfNote(backend), appListing([], [listedAction(annotate)]));
    failBlobCounts();
    const untold = pageOf(runtime);
    await expect(untold.growth.blobCountPast(0)).rejects.toThrow("the channel closed before the store grew");
    await untold.isDoneTelling;
    mendBlobCounts();

    const { client, growth } = pageOf(runtime);
    const readCount = await growth.blobCountPast(0);
    await client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    expect(await growth.blobCountPast(readCount)).toBe(readCount + 1);
  });

  it("is done telling a page once the channel to it closes, and performs for the others", async () => {
    const runtime = new Runtime(await queryableOfNote(), appListing([], [listedAction(annotate)]));
    const [pageEnd, runtimeEnd] = channelEnds();
    const isDoneTelling = runtime.tellOfGrowth(runtimeEnd);
    const growth = new Growth(pageEnd);
    const readCount = await growth.blobCountPast(0);
    pageEnd.close();
    await isDoneTelling;

    const page = pageOf(runtime);
    await page.client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    expect(await page.growth.blobCountPast(readCount)).toBe(readCount + 1);
  });
});
