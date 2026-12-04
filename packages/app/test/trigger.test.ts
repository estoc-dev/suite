import { setImmediate } from "node:timers/promises";
import { encodeObject, LinkValue } from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { Client, Growth, type ListedAction, listedAction, Runtime, type Trigger } from "../src/index.ts";
import {
  annotate,
  appListing,
  channelEnds,
  lateNote,
  note,
  noteSchema,
  storeOfNote,
  writeThenFail,
} from "./fixtures.ts";

type AnnotateData = DataOf<typeof annotate.requestSchema>;
type WriteThenFailData = DataOf<typeof writeThenFail.requestSchema>;

const runtimeOf = async (actions: readonly ListedAction[], ...triggers: readonly Trigger[]) =>
  new Runtime(await storeOfNote(), appListing([], actions, [], triggers));

function pageOf(runtime: Runtime): { client: Client; growth: Growth } {
  const [callsPageEnd, callsRuntimeEnd] = channelEnds();
  const [growthPageEnd, growthRuntimeEnd] = channelEnds();
  runtime.serve(callsRuntimeEnd);
  runtime.tellOfGrowth(growthRuntimeEnd);
  return { client: new Client(callsPageEnd), growth: new Growth(growthPageEnd) };
}

const unabortedSignal = () => new AbortController().signal;

const annotationOf = (text: string) => encodeObject(noteSchema, { text, image: new LinkValue(note.link) });

describe("a runtime that runs the triggers of its app", () => {
  it("has the action of a trigger performed on a request that the trigger hands it, and tells a page the count of blobs once it wrote", async () => {
    const annotating: Trigger<AnnotateData> = {
      action: listedAction(annotate),
      run: (host) => host.perform({ note: new LinkValue(note.link), text: "from a trigger" }),
    };
    const runtime = await runtimeOf([], annotating);
    const { client, growth } = pageOf(runtime);
    const readCount = await growth.blobCountPast(-1);

    await runtime.runTriggers(unabortedSignal());
    expect(await growth.blobCountPast(readCount)).toBe(readCount + 1);
    const annotation = annotationOf("from a trigger");
    expect(await client.get(annotation.link)).toEqual(annotation.bytes);
  });

  it("has an action performed for a trigger though the app does not list it for a page", async () => {
    const annotating: Trigger<AnnotateData> = {
      action: listedAction(annotate),
      run: (host) => host.perform({ note: new LinkValue(note.link), text: "from a trigger" }),
    };
    const runtime = await runtimeOf([], annotating);
    const { client } = pageOf(runtime);
    const request = { note: new LinkValue(note.link), text: "from a page" };

    await expect(client.perform(annotate, request)).rejects.toThrow("no action takes a request written to");
    await runtime.runTriggers(unabortedSignal());
    expect(await client.get(annotationOf("from a trigger").link)).toBeDefined();
    expect(await client.get(annotationOf("from a page").link)).toBeUndefined();
  });

  it("fails what a trigger has performed with what failed the action, and fails itself with what failed a trigger", async () => {
    const performErrors: unknown[] = [];
    const failing: Trigger<WriteThenFailData> = {
      action: listedAction(writeThenFail),
      async run(host) {
        await host.perform({}).catch((error: unknown) => performErrors.push(error));
        await host.perform({});
      },
    };
    const runtime = await runtimeOf([], failing);
    const { client } = pageOf(runtime);

    await expect(runtime.runTriggers(unabortedSignal())).rejects.toThrow("the action failed after it wrote");
    expect(performErrors).toEqual([new Error("the action failed after it wrote")]);
    expect(await client.get(lateNote.link)).toEqual(lateNote.bytes);
  });

  it("gives a trigger a reading that holds what an action that a page had performed wrote", async () => {
    const annotation = annotationOf("seen");
    const readBlobs: unknown[] = [];
    const reading: Trigger<AnnotateData> = {
      action: listedAction(annotate),
      async run(host) {
        readBlobs.push(await (await host.reading()).get(annotation.link));
      },
    };
    const runtime = await runtimeOf([listedAction(annotate)], reading);
    const { client } = pageOf(runtime);

    await runtime.runTriggers(unabortedSignal());
    await client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    await runtime.runTriggers(unabortedSignal());
    expect(readBlobs).toEqual([undefined, annotation.bytes]);
  });

  it("hands each trigger its signal, and is done once each of them has ended", async () => {
    const waiting: Trigger<AnnotateData> = {
      action: listedAction(annotate),
      run: (_, signal) => new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true })),
    };
    const runtime = await runtimeOf([], waiting, waiting);
    const controller = new AbortController();
    let isDone = false;
    const run = runtime.runTriggers(controller.signal).then(() => {
      isDone = true;
    });

    await setImmediate();
    expect(isDone).toBe(false);
    controller.abort();
    await run;
  });
});
