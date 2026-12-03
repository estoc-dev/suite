import { setImmediate } from "node:timers/promises";
import { Caller } from "@estoc/channel";
import { LinkValue, readObject } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { growthCall } from "../src/calls.ts";
import { Client, Growth, listedAction, Runtime } from "../src/index.ts";
import {
  annotate,
  appListing,
  channelEnds,
  clientOf,
  emptyStore,
  lateNote,
  note,
  noteSchema,
  storeOfNote,
  storeWithFailingSnapshots,
  tellTime,
  writeThenFail,
} from "./fixtures.ts";

function toldGrowth(): { growth: Growth; tell(blobCount: number): Promise<unknown>; close(): void } {
  const [near, far] = channelEnds();
  const caller = new Caller(far);
  return {
    growth: new Growth(near),
    tell: (blobCount) => caller.call(growthCall, { blobCount }),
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
    await expect(growth.blobCountPast(4)).rejects.toThrow("the channel is closed");
    expect(await growth.blobCountPast(3)).toBe(4);
  });
});

function pageOf(runtime: Runtime): { client: Client; growth: Growth; isDoneTelling: Promise<void> } {
  const [calls, served] = channelEnds();
  const [told, telling] = channelEnds();
  runtime.serve(served);
  return { client: new Client(calls), growth: new Growth(told), isDoneTelling: runtime.tellOfGrowth(telling) };
}

const blobCountOf = async (client: Client) => (await client.page("Blobs", 0, 0)).blobCount;

describe("a runtime", () => {
  it("tells a page that joins the count of blobs the store holds", async () => {
    const { client, growth } = pageOf(new Runtime(await storeOfNote(), appListing()));
    expect(await growth.blobCountPast(0)).toBe(await blobCountOf(client));
  });

  it("tells each page the count of blobs once an action that another had performed wrote", async () => {
    const runtime = new Runtime(await storeOfNote(), appListing([], [listedAction(annotate)]));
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
    const runtime = new Runtime(emptyStore(), appListing([], [listedAction(writeThenFail)]));
    const { client, growth } = pageOf(runtime);
    const growthPastNone = growth.blobCountPast(0);
    await expect(client.perform(writeThenFail, {})).rejects.toThrow("the action failed after it wrote");
    expect(await growthPastNone).toBe(await blobCountOf(client));
    expect(await client.get(lateNote.link)).toEqual(lateNote.bytes);
  });

  it("tells a page no higher count once an action wrote nothing", async () => {
    const actions = [listedAction(tellTime, { clock: () => 9_000 }), listedAction(annotate)];
    const runtime = new Runtime(await storeOfNote(), appListing([], actions));
    const { client, growth } = pageOf(runtime);
    const readCount = await blobCountOf(client);
    const growthPastRead = growth.blobCountPast(readCount);
    await client.perform(tellTime, {});
    await client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    expect(await growthPastRead).toBe(readCount + 1);
  });

  it("gives one that performs what its action gave, where the count of blobs is not read once it wrote", async () => {
    const { store, failSnapshotsOnceWritten } = storeWithFailingSnapshots(await storeOfNote());
    const client = clientOf(store, appListing([], [listedAction(annotate)]));
    failSnapshotsOnceWritten();
    const { result } = await client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    expect((await readObject(client, result.data.annotation.link, noteSchema)).data.text).toBe("seen");
  });

  it("closes the channel to a page where the count of blobs is not read once an action wrote", async () => {
    const { store, failSnapshotsOnceWritten } = storeWithFailingSnapshots(await storeOfNote());
    const runtime = new Runtime(store, appListing([], [listedAction(annotate)]));
    const { client, growth, isDoneTelling } = pageOf(runtime);
    const readCount = await growth.blobCountPast(0);
    const isGrowthFailing = expect(growth.blobCountPast(readCount)).rejects.toThrow(
      "the channel closed before the store grew",
    );
    failSnapshotsOnceWritten();
    await client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    await isGrowthFailing;
    await isDoneTelling;
  });

  it("gives one that performs the failure of its action, where the count of blobs is not read after it", async () => {
    const { store, failSnapshotsOnceWritten } = storeWithFailingSnapshots(emptyStore());
    const client = clientOf(store, appListing([], [listedAction(writeThenFail)]));
    failSnapshotsOnceWritten();
    await expect(client.perform(writeThenFail, {})).rejects.toThrow("the action failed after it wrote");
  });

  it("closes the channel to a page that joins where the count of blobs is not read, and tells the others once it is", async () => {
    const { store, failSnapshots, mendSnapshots } = storeWithFailingSnapshots(await storeOfNote());
    const runtime = new Runtime(store, appListing([], [listedAction(annotate)]));
    failSnapshots();
    const untold = pageOf(runtime);
    await expect(untold.growth.blobCountPast(0)).rejects.toThrow("the channel closed before the store grew");
    await untold.isDoneTelling;
    mendSnapshots();

    const { client, growth } = pageOf(runtime);
    const readCount = await growth.blobCountPast(0);
    await client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    expect(await growth.blobCountPast(readCount)).toBe(readCount + 1);
  });

  it("is done telling a page once the channel to it closes, and performs for the others", async () => {
    const runtime = new Runtime(await storeOfNote(), appListing([], [listedAction(annotate)]));
    const [told, telling] = channelEnds();
    const isDoneTelling = runtime.tellOfGrowth(telling);
    const growth = new Growth(told);
    const readCount = await growth.blobCountPast(0);
    told.close();
    await isDoneTelling;

    const page = pageOf(runtime);
    await page.client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    expect(await page.growth.blobCountPast(readCount)).toBe(readCount + 1);
  });
});
