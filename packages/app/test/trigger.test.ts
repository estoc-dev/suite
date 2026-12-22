import { getEventListeners } from "node:events";
import { setImmediate } from "node:timers/promises";
import { AbsentBlob, type Blob, encodeObject, Reference } from "@estoc/object";

import { describe, expect, it } from "vitest";
import { Client, Growth, type ListedAction, listedAction, Runtime, Trigger, type TriggerHost } from "../src/index.ts";
import {
  annotate,
  appListing,
  channelEnds,
  lateNote,
  note,
  noteSchema,
  queryableOfNote,
  writeThenFail,
} from "./fixtures.ts";

const runtimeOf = async (actions: readonly ListedAction[], ...triggers: readonly Trigger[]) =>
  new Runtime(await queryableOfNote(), appListing([], actions, [], triggers));

function pageOf(runtime: Runtime): { client: Client; growth: Growth } {
  const [callsPageEnd, callsRuntimeEnd] = channelEnds();
  const [growthPageEnd, growthRuntimeEnd] = channelEnds();
  runtime.serve(callsRuntimeEnd);
  runtime.tellOfGrowth(growthRuntimeEnd);
  return { client: new Client(callsPageEnd), growth: new Growth(growthPageEnd) };
}

const unabortedSignal = () => new AbortController().signal;

const annotationOf = (text: string) => encodeObject(noteSchema, { text, image: Reference.fromBlob(note) });

const handEmptyRequest = (host: TriggerHost<typeof writeThenFail.requestSchema>) => host.perform({});

describe("a trigger", () => {
  it("is refused by the compiler where, listed by an app, its function hands its host another request than that of its action", () => {
    appListing(
      [],
      [],
      [],
      [
        // @ts-expect-error: the text of a request of Annotate is a string.
        new Trigger(listedAction(annotate), (host) => host.perform({ note: Reference.fromBlob(note), text: 7 })),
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
  it("has the action of a trigger performed on a request that the trigger hands it, and tells a page the revision of the store once it wrote", async () => {
    const annotationTrigger = new Trigger(listedAction(annotate), (host) =>
      host.perform({ note: Reference.fromBlob(note), text: "from a trigger" }),
    );
    const runtime = await runtimeOf([], annotationTrigger);
    const { client, growth } = pageOf(runtime);
    const readRevision = await growth.revisionPast(-1);

    await runtime.runTriggers(unabortedSignal());
    expect(await growth.revisionPast(readRevision)).toBe(readRevision + 1);
    const annotation = annotationOf("from a trigger");
    expect((await client.readBlob(annotation.link)).bytes).toEqual(annotation.bytes);
  });

  it("has an action performed for a trigger though the app does not list it for a page", async () => {
    const annotationTrigger = new Trigger(listedAction(annotate), (host) =>
      host.perform({ note: Reference.fromBlob(note), text: "from a trigger" }),
    );
    const runtime = await runtimeOf([], annotationTrigger);
    const { client } = pageOf(runtime);
    const request = { note: Reference.fromBlob(note), text: "from a page" };

    await expect(client.perform(annotate, request)).rejects.toThrow("no action takes a request written to");
    await runtime.runTriggers(unabortedSignal());
    expect((await client.readBlob(annotationOf("from a trigger").link)).link).toBe(annotationOf("from a trigger").link);
    await expect(client.readBlob(annotationOf("from a page").link)).rejects.toThrow(
      new AbsentBlob(annotationOf("from a page").link).message,
    );
  });

  it("runs triggers whose actions take different requests", async () => {
    const annotationTrigger = new Trigger(listedAction(annotate), (host) =>
      host.perform({ note: Reference.fromBlob(note), text: "from a trigger" }),
    );
    const lateNoteTrigger = new Trigger(listedAction(writeThenFail), (host) => host.perform({}).catch(() => {}));
    const runtime = await runtimeOf([], annotationTrigger, lateNoteTrigger);
    const { client } = pageOf(runtime);

    await runtime.runTriggers(unabortedSignal());
    expect((await client.readBlob(annotationOf("from a trigger").link)).link).toBe(annotationOf("from a trigger").link);
    expect((await client.readBlob(lateNote.link)).bytes).toEqual(lateNote.bytes);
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
    expect((await client.readBlob(lateNote.link)).bytes).toEqual(lateNote.bytes);
  });

  it("fails what a trigger has performed on data that the request schema of its action refuses, and begins no action", async () => {
    const performErrors: unknown[] = [];
    const request = { note: Reference.fromBlob(note), text: "from a trigger", mood: "glad" };
    const misfitTrigger = new Trigger(listedAction(annotate), (host) =>
      host.perform(request).catch((error: unknown) => {
        performErrors.push(error);
      }),
    );
    const runtime = await runtimeOf([], misfitTrigger);
    const { client } = pageOf(runtime);
    const { revision } = await client.snapshot();

    await runtime.runTriggers(unabortedSignal());
    expect(performErrors).toEqual([
      expect.objectContaining({ message: expect.stringContaining("the data does not fit its schema") }),
    ]);
    expect((await client.snapshot()).revision).toBe(revision);
  });

  it("fails itself with what a trigger threw before it returned a promise, and runs the triggers listed after that one", async () => {
    const triggerError = new Error("the trigger has no source");
    const throwingTrigger = new Trigger(listedAction(annotate), () => {
      throw triggerError;
    });
    const annotationEnd = Promise.withResolvers<void>();
    const annotationTrigger = new Trigger(listedAction(annotate), async (host) => {
      await host.perform({ note: Reference.fromBlob(note), text: "from a trigger" });
      annotationEnd.resolve();
    });
    const runtime = await runtimeOf([], throwingTrigger, annotationTrigger);
    const { client } = pageOf(runtime);

    await expect(runtime.runTriggers(unabortedSignal())).rejects.toBe(triggerError);
    await annotationEnd.promise;
    expect((await client.readBlob(annotationOf("from a trigger").link)).link).toBe(annotationOf("from a trigger").link);
  });

  it("gives a trigger a reading that holds what an action that a page had performed wrote", async () => {
    const annotation = annotationOf("seen");
    const readBlobs: (Blob | undefined)[] = [];
    const readingTrigger = new Trigger(listedAction(annotate), async (host) => {
      readBlobs.push(await (await host.reading()).get(annotation.link));
    });
    const runtime = await runtimeOf([listedAction(annotate)], readingTrigger);
    const { client } = pageOf(runtime);

    await runtime.runTriggers(unabortedSignal());
    await client.perform(annotate, { note: Reference.fromBlob(note), text: "seen" });
    await runtime.runTriggers(unabortedSignal());
    expect(readBlobs.map((blob) => blob?.link)).toEqual([undefined, annotation.link]);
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

  it("gives a trigger the revision of the store once an action that a page had performed wrote after the reading that the trigger took", async () => {
    const readRevision = Promise.withResolvers<number>();
    const grownRevisions: number[] = [];
    const watchingTrigger = new Trigger(listedAction(annotate), async (host) => {
      const { revision } = (await host.reading()).snapshot;
      readRevision.resolve(revision);
      grownRevisions.push(await host.revisionPast(revision));
    });
    const runtime = await runtimeOf([listedAction(annotate)], watchingTrigger);
    const { client } = pageOf(runtime);
    const run = runtime.runTriggers(unabortedSignal());
    const revision = await readRevision.promise;

    await client.perform(annotate, { note: Reference.fromBlob(note), text: "seen" });
    await run;
    expect(grownRevisions).toEqual([revision + 1]);
  });

  it("gives a trigger the revision of the store at once where an action wrote between the reading that the trigger took and its asking", async () => {
    const readRevision = Promise.withResolvers<number>();
    const writeCompletion = Promise.withResolvers<void>();
    const grownRevisions: number[] = [];
    const lateTrigger = new Trigger(listedAction(annotate), async (host) => {
      const { revision } = (await host.reading()).snapshot;
      readRevision.resolve(revision);
      await writeCompletion.promise;
      grownRevisions.push(await host.revisionPast(revision));
    });
    const runtime = await runtimeOf([listedAction(annotate)], lateTrigger);
    const { client } = pageOf(runtime);
    const run = runtime.runTriggers(unabortedSignal());
    const revision = await readRevision.promise;

    await client.perform(annotate, { note: Reference.fromBlob(note), text: "seen" });
    writeCompletion.resolve();
    await run;
    expect(grownRevisions).toEqual([revision + 1]);
  });

  it("gives a trigger the revision of the store once the action of another trigger wrote", async () => {
    const readRevision = Promise.withResolvers<number>();
    const grownRevisions: number[] = [];
    const watchingTrigger = new Trigger(listedAction(annotate), async (host) => {
      const { revision } = (await host.reading()).snapshot;
      readRevision.resolve(revision);
      grownRevisions.push(await host.revisionPast(revision));
    });
    const annotationTrigger = new Trigger(listedAction(annotate), async (host) => {
      await readRevision.promise;
      await host.perform({ note: Reference.fromBlob(note), text: "from a trigger" });
    });
    const runtime = await runtimeOf([], watchingTrigger, annotationTrigger);

    await runtime.runTriggers(unabortedSignal());
    expect(grownRevisions).toEqual([(await readRevision.promise) + 1]);
  });

  it("has a trigger that asks past a revision wait until an action writes, though the store was past that as the triggers started", async () => {
    let grownRevision: number | undefined;
    const waitingTrigger = new Trigger(listedAction(annotate), async (host) => {
      grownRevision = await host.revisionPast(-1);
    });
    const runtime = await runtimeOf([listedAction(annotate)], waitingTrigger);
    const { client, growth } = pageOf(runtime);
    const readRevision = await growth.revisionPast(-1);
    const run = runtime.runTriggers(unabortedSignal());

    await setImmediate();
    expect(grownRevision).toBeUndefined();
    await client.perform(annotate, { note: Reference.fromBlob(note), text: "seen" });
    await run;
    expect(grownRevision).toBe(readRevision + 1);
  });

  it("gives a trigger the revision of the store though a trigger listed before it has failed the run", async () => {
    const triggerError = new Error("the trigger has no source");
    const throwingTrigger = new Trigger(listedAction(annotate), () => {
      throw triggerError;
    });
    const readRevision = Promise.withResolvers<number>();
    const grownRevision = Promise.withResolvers<number>();
    const watchingTrigger = new Trigger(listedAction(annotate), async (host) => {
      const { revision } = (await host.reading()).snapshot;
      readRevision.resolve(revision);
      grownRevision.resolve(await host.revisionPast(revision));
    });
    const runtime = await runtimeOf([listedAction(annotate)], throwingTrigger, watchingTrigger);
    const { client } = pageOf(runtime);

    await expect(runtime.runTriggers(unabortedSignal())).rejects.toBe(triggerError);
    const revision = await readRevision.promise;
    await client.perform(annotate, { note: Reference.fromBlob(note), text: "seen" });
    expect(await grownRevision.promise).toBe(revision + 1);
  });

  it("fails what a trigger waits for once its signal aborts, and what the trigger asks after", async () => {
    const waitErrors: unknown[] = [];
    const waitingTrigger = new Trigger(listedAction(annotate), async (host) => {
      await host.revisionPast(Number.MAX_SAFE_INTEGER).catch((error: unknown) => waitErrors.push(error));
      await host.revisionPast(Number.MAX_SAFE_INTEGER).catch((error: unknown) => waitErrors.push(error));
    });
    const runtime = await runtimeOf([], waitingTrigger);
    const controller = new AbortController();
    const run = runtime.runTriggers(controller.signal);

    await setImmediate();
    expect(waitErrors).toEqual([]);
    controller.abort();
    await run;
    const stopError = new Error("the triggers were stopped");
    expect(waitErrors).toEqual([stopError, stopError]);
  });

  it("fails what a trigger asks of its host after its signal aborted, though the store had grown past the revision that the trigger asks past, and begins no action", async () => {
    const readRevision = Promise.withResolvers<number>();
    const abortCompletion = Promise.withResolvers<void>();
    const askErrors: unknown[] = [];
    const lateTrigger = new Trigger(listedAction(annotate), async (host) => {
      const { revision } = (await host.reading()).snapshot;
      readRevision.resolve(revision);
      await abortCompletion.promise;
      await host.revisionPast(revision).catch((error: unknown) => askErrors.push(error));
      await host
        .perform({ note: Reference.fromBlob(note), text: "after the abort" })
        .catch((error: unknown) => askErrors.push(error));
      await host.reading().catch((error: unknown) => askErrors.push(error));
    });
    const runtime = await runtimeOf([listedAction(annotate)], lateTrigger);
    const { client } = pageOf(runtime);
    const controller = new AbortController();
    const run = runtime.runTriggers(controller.signal);

    await readRevision.promise;
    await client.perform(annotate, { note: Reference.fromBlob(note), text: "seen" });
    controller.abort();
    abortCompletion.resolve();
    await run;
    const stopError = new Error("the triggers were stopped");
    expect(askErrors).toEqual([stopError, stopError, stopError]);
    await expect(client.readBlob(annotationOf("after the abort").link)).rejects.toThrow(
      new AbsentBlob(annotationOf("after the abort").link).message,
    );
  });

  it("fails what a trigger asks where its signal had aborted before the triggers ran", async () => {
    const askingTrigger = new Trigger(listedAction(annotate), async (host) => {
      await host.revisionPast(-1);
    });
    const runtime = await runtimeOf([], askingTrigger);

    await expect(runtime.runTriggers(AbortSignal.abort())).rejects.toThrow("the triggers were stopped");
  });

  it("leaves nothing listening to its signal once each of its triggers has ended, whether or not one of them failed", async () => {
    const triggerError = new Error("the trigger has no source");
    const failingTrigger = new Trigger(listedAction(annotate), async () => {
      throw triggerError;
    });
    const laterEnd = Promise.withResolvers<void>();
    const readingTrigger = new Trigger(listedAction(annotate), async (host) => {
      await host.reading();
      await laterEnd.promise;
    });
    const { signal } = new AbortController();

    await (await runtimeOf([])).runTriggers(signal);
    expect(getEventListeners(signal, "abort")).toEqual([]);
    const failingRun = (await runtimeOf([], failingTrigger, readingTrigger)).runTriggers(signal);
    await expect(failingRun).rejects.toBe(triggerError);
    expect(getEventListeners(signal, "abort")).toHaveLength(1);
    laterEnd.resolve();
    await setImmediate();
    expect(getEventListeners(signal, "abort")).toEqual([]);
    await (await runtimeOf([], readingTrigger)).runTriggers(signal);
    expect(getEventListeners(signal, "abort")).toEqual([]);
  });
});
