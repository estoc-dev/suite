import { setImmediate } from "node:timers/promises";
import { encodeObject, LinkValue } from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { Client, Growth, type ListedAction, listedAction, Runtime, Trigger, type TriggerHost } from "../src/index.ts";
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

const handEmptyRequest = (host: TriggerHost<DataOf<typeof writeThenFail.requestSchema>>) => host.perform({});

describe("a trigger", () => {
  it("is refused by the compiler where, listed by an app, its function hands its host another request than that of its action", () => {
    appListing(
      [],
      [],
      [],
      [
        // @ts-expect-error: the text of a request of Annotate is a string.
        new Trigger(listedAction(annotate), (host) => host.perform({ note: new LinkValue(note.link), text: 7 })),
      ],
    );
  });

  it("is refused by the compiler where its function takes the host of another action, whose request leaves out fields that its own action requires", () => {
    new Trigger(listedAction(writeThenFail), handEmptyRequest);
    // @ts-expect-error: a request of Annotate holds a note and a text.
    new Trigger(listedAction(annotate), handEmptyRequest);
  });

  it("is refused by the compiler where its function hands its host on as the host of another action, whose request leaves out fields that its own action requires", () => {
    new Trigger(listedAction(writeThenFail), (host) => handEmptyRequest(host));
    // @ts-expect-error: a request of Annotate holds a note and a text.
    new Trigger(listedAction(annotate), (host) => handEmptyRequest(host));
  });

  it("is refused by the compiler where it is a plain object that holds an action and a `run` function, listed by an app", () => {
    const pair = { action: listedAction(annotate), run: async () => {} };
    // @ts-expect-error: an app lists what `Trigger` made.
    appListing([], [], [], [pair]);
  });
});

describe("a runtime that runs the triggers of its app", () => {
  it("has the action of a trigger performed on a request that the trigger hands it, and tells a page the count of blobs once it wrote", async () => {
    const annotationTrigger = new Trigger(listedAction(annotate), (host) =>
      host.perform({ note: new LinkValue(note.link), text: "from a trigger" }),
    );
    const runtime = await runtimeOf([], annotationTrigger);
    const { client, growth } = pageOf(runtime);
    const readCount = await growth.blobCountPast(-1);

    await runtime.runTriggers(unabortedSignal());
    expect(await growth.blobCountPast(readCount)).toBe(readCount + 1);
    const annotation = annotationOf("from a trigger");
    expect(await client.get(annotation.link)).toEqual(annotation.bytes);
  });

  it("has an action performed for a trigger though the app does not list it for a page", async () => {
    const annotationTrigger = new Trigger(listedAction(annotate), (host) =>
      host.perform({ note: new LinkValue(note.link), text: "from a trigger" }),
    );
    const runtime = await runtimeOf([], annotationTrigger);
    const { client } = pageOf(runtime);
    const request = { note: new LinkValue(note.link), text: "from a page" };

    await expect(client.perform(annotate, request)).rejects.toThrow("no action takes a request written to");
    await runtime.runTriggers(unabortedSignal());
    expect(await client.get(annotationOf("from a trigger").link)).toBeDefined();
    expect(await client.get(annotationOf("from a page").link)).toBeUndefined();
  });

  it("runs triggers whose actions take different requests", async () => {
    const annotationTrigger = new Trigger(listedAction(annotate), (host) =>
      host.perform({ note: new LinkValue(note.link), text: "from a trigger" }),
    );
    const lateNoteTrigger = new Trigger(listedAction(writeThenFail), (host) => host.perform({}).catch(() => {}));
    const runtime = await runtimeOf([], annotationTrigger, lateNoteTrigger);
    const { client } = pageOf(runtime);

    await runtime.runTriggers(unabortedSignal());
    expect(await client.get(annotationOf("from a trigger").link)).toBeDefined();
    expect(await client.get(lateNote.link)).toEqual(lateNote.bytes);
  });

  it("fails what a trigger has performed with what failed the action, and fails itself with what failed a trigger", async () => {
    const performErrors: unknown[] = [];
    const failingTrigger = new Trigger(listedAction(writeThenFail), async (host) => {
      await host.perform({}).catch((error: unknown) => performErrors.push(error));
      await host.perform({});
    });
    const runtime = await runtimeOf([], failingTrigger);
    const { client } = pageOf(runtime);

    await expect(runtime.runTriggers(unabortedSignal())).rejects.toThrow("the action failed after it wrote");
    expect(performErrors).toEqual([new Error("the action failed after it wrote")]);
    expect(await client.get(lateNote.link)).toEqual(lateNote.bytes);
  });

  it("fails itself with what a trigger threw before it returned a promise, and runs the triggers listed after that one", async () => {
    const thrown = new Error("the trigger has no source");
    const throwingTrigger = new Trigger(listedAction(annotate), () => {
      throw thrown;
    });
    const annotationEnd = Promise.withResolvers<void>();
    const annotationTrigger = new Trigger(listedAction(annotate), async (host) => {
      await host.perform({ note: new LinkValue(note.link), text: "from a trigger" });
      annotationEnd.resolve();
    });
    const runtime = await runtimeOf([], throwingTrigger, annotationTrigger);
    const { client } = pageOf(runtime);

    await expect(runtime.runTriggers(unabortedSignal())).rejects.toBe(thrown);
    await annotationEnd.promise;
    expect(await client.get(annotationOf("from a trigger").link)).toBeDefined();
  });

  it("gives a trigger a reading that holds what an action that a page had performed wrote", async () => {
    const annotation = annotationOf("seen");
    const readBlobs: unknown[] = [];
    const readingTrigger = new Trigger(listedAction(annotate), async (host) => {
      readBlobs.push(await (await host.reading()).get(annotation.link));
    });
    const runtime = await runtimeOf([listedAction(annotate)], readingTrigger);
    const { client } = pageOf(runtime);

    await runtime.runTriggers(unabortedSignal());
    await client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    await runtime.runTriggers(unabortedSignal());
    expect(readBlobs).toEqual([undefined, annotation.bytes]);
  });

  it("hands each trigger its signal, and is done once each of them has ended", async () => {
    const handedSignals: AbortSignal[] = [];
    const earlierEnd = Promise.withResolvers<void>();
    const laterEnd = Promise.withResolvers<void>();
    const waitingTriggers = [earlierEnd, laterEnd].map(
      ({ promise }) =>
        new Trigger(listedAction(annotate), (_, signal) => {
          handedSignals.push(signal);
          return promise;
        }),
    );
    const runtime = await runtimeOf([], ...waitingTriggers);
    const { signal } = new AbortController();
    let isDone = false;
    const run = runtime.runTriggers(signal).then(() => {
      isDone = true;
    });

    earlierEnd.resolve();
    await setImmediate();
    expect(handedSignals.map((handedSignal) => handedSignal === signal)).toEqual([true, true]);
    expect(isDone).toBe(false);
    laterEnd.resolve();
    await run;
  });
});
