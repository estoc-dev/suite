import { getEventListeners } from "node:events";
import { setImmediate } from "node:timers/promises";
import { AbsentBlob, type Blob, encodeObject, type Link, type SchemaObject } from "@estoc/object";

import { describe, expect, it } from "vitest";
import { Client, type ListedAction, listedAction, Runtime, Trigger, type TriggerHost } from "../src/index.ts";
import {
  annotate,
  appListing,
  channelEnds,
  lateNote,
  note,
  noteSchema,
  queryableOfNote,
  readHeadName,
  writeThenFail,
} from "./fixtures.ts";

const runtimeOf = async (actions: readonly ListedAction[], ...triggers: readonly Trigger[]) =>
  new Runtime(await queryableOfNote(), appListing([], actions, [], triggers));

function pageOf(runtime: Runtime): { client: Client } {
  const [pageEnd, runtimeEnd] = channelEnds();
  runtime.serve(runtimeEnd);
  return { client: new Client(pageEnd) };
}

const readReadingName = async (host: Pick<TriggerHost<SchemaObject>, "reading">) => (await host.reading()).readName();

const readPageHeadName = async (runtime: Runtime) => (await pageOf(runtime).client.snapshot()).name;

const unabortedSignal = () => new AbortController().signal;

const annotationOf = (text: string) => encodeObject(noteSchema, { text, image: note });

const handEmptyRequest = (host: TriggerHost<typeof writeThenFail.requestSchema>) => host.perform({});

describe("a trigger", () => {
  it("is refused by the compiler where, listed by an app, its function hands its host another request than that of its action", () => {
    appListing(
      [],
      [],
      [],
      [
        // @ts-expect-error: the text of a request of Annotate is a string.
        new Trigger(listedAction(annotate), (host) => host.perform({ note, text: 7 })),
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
  it("has the action of a trigger performed on a request that the trigger hands it, and gives a page a head other than the one it read once it wrote", async () => {
    const annotationTrigger = new Trigger(listedAction(annotate), (host) =>
      host.perform({ note, text: "from a trigger" }),
    );
    const runtime = await runtimeOf([], annotationTrigger);
    const { client } = pageOf(runtime);
    const { name } = await client.snapshot();

    await runtime.runTriggers(unabortedSignal());
    expect((await client.readHeadOtherThan(name)).name).toBe((await client.snapshot()).name);
    const annotation = annotationOf("from a trigger");
    expect((await client.readBlob(annotation.link)).bytes).toEqual(annotation.bytes);
  });

  it("has an action performed for a trigger though the app does not list it for a page", async () => {
    const annotationTrigger = new Trigger(listedAction(annotate), (host) =>
      host.perform({ note, text: "from a trigger" }),
    );
    const runtime = await runtimeOf([], annotationTrigger);
    const { client } = pageOf(runtime);
    const request = { note, text: "from a page" };

    await expect(client.perform(annotate, request)).rejects.toThrow("no action takes a request written to");
    await runtime.runTriggers(unabortedSignal());
    expect((await client.readBlob(annotationOf("from a trigger").link)).link).toBe(annotationOf("from a trigger").link);
    await expect(client.readBlob(annotationOf("from a page").link)).rejects.toThrow(
      new AbsentBlob(annotationOf("from a page").link).message,
    );
  });

  it("runs triggers whose actions take different requests", async () => {
    const annotationTrigger = new Trigger(listedAction(annotate), (host) =>
      host.perform({ note, text: "from a trigger" }),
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
    const request = { note, text: "from a trigger", mood: "glad" };
    const misfitTrigger = new Trigger(listedAction(annotate), (host) =>
      host.perform(request).catch((error: unknown) => {
        performErrors.push(error);
      }),
    );
    const runtime = await runtimeOf([], misfitTrigger);
    const { client } = pageOf(runtime);
    const { name } = await client.snapshot();

    await runtime.runTriggers(unabortedSignal());
    expect(performErrors).toEqual([
      expect.objectContaining({ message: expect.stringContaining("the data does not fit its schema") }),
    ]);
    expect((await client.snapshot()).name).toBe(name);
  });

  it("fails itself with what a trigger threw before it returned a promise, and runs the triggers listed after that one", async () => {
    const triggerError = new Error("the trigger has no source");
    const throwingTrigger = new Trigger(listedAction(annotate), () => {
      throw triggerError;
    });
    const annotationEnd = Promise.withResolvers<void>();
    const annotationTrigger = new Trigger(listedAction(annotate), async (host) => {
      await host.perform({ note, text: "from a trigger" });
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
    await client.perform(annotate, { note, text: "seen" });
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

  it("ends the wait of a trigger for a head other than that of the reading it took once an action that a page had performed wrote", async () => {
    const readName = Promise.withResolvers<Link<unknown>>();
    const otherNames: Link<unknown>[] = [];
    const watchingTrigger = new Trigger(listedAction(annotate), async (host) => {
      const name = await readReadingName(host);
      readName.resolve(name);
      await host.waitForHeadOtherThan(name);
      otherNames.push(await readReadingName(host));
    });
    const runtime = await runtimeOf([listedAction(annotate)], watchingTrigger);
    const { client } = pageOf(runtime);
    const run = runtime.runTriggers(unabortedSignal());
    const name = await readName.promise;

    await setImmediate();
    expect(otherNames).toEqual([]);
    await client.perform(annotate, { note, text: "seen" });
    await run;
    expect(otherNames).toEqual([(await client.snapshot()).name]);
    expect(otherNames).not.toContain(name);
  });

  it("ends the wait of a trigger at once where an action wrote between the reading that the trigger took and its asking", async () => {
    const readName = Promise.withResolvers<Link<unknown>>();
    const writeCompletion = Promise.withResolvers<void>();
    const lateTrigger = new Trigger(listedAction(annotate), async (host) => {
      const name = await readReadingName(host);
      readName.resolve(name);
      await writeCompletion.promise;
      await host.waitForHeadOtherThan(name);
    });
    const runtime = await runtimeOf([listedAction(annotate)], lateTrigger);
    const { client } = pageOf(runtime);
    const run = runtime.runTriggers(unabortedSignal());
    await readName.promise;

    await client.perform(annotate, { note, text: "seen" });
    writeCompletion.resolve();
    await run;
  });

  it("ends the wait of a trigger once the action of another trigger wrote", async () => {
    const readName = Promise.withResolvers<Link<unknown>>();
    const otherNames: Link<unknown>[] = [];
    const watchingTrigger = new Trigger(listedAction(annotate), async (host) => {
      const name = await readReadingName(host);
      readName.resolve(name);
      await host.waitForHeadOtherThan(name);
      otherNames.push(await readReadingName(host));
    });
    const annotationTrigger = new Trigger(listedAction(annotate), async (host) => {
      await readName.promise;
      await host.perform({ note, text: "from a trigger" });
    });
    const runtime = await runtimeOf([], watchingTrigger, annotationTrigger);

    await runtime.runTriggers(unabortedSignal());
    expect(otherNames).toEqual([await readPageHeadName(runtime)]);
    expect(otherNames).not.toContain(await readName.promise);
  });

  it("ends the wait of a trigger at once where it names a collection that the head of the store is not", async () => {
    const askingTrigger = new Trigger(listedAction(annotate), (host) => host.waitForHeadOtherThan(note.link));
    const runtime = await runtimeOf([], askingTrigger);

    await runtime.runTriggers(unabortedSignal());
  });

  it("ends the wait of a trigger once a batch is committed to the store and not by an action", async () => {
    const queryable = await queryableOfNote();
    const readName = Promise.withResolvers<Link<unknown>>();
    const otherNames: Link<unknown>[] = [];
    const watchingTrigger = new Trigger(listedAction(annotate), async (host) => {
      const name = await readReadingName(host);
      readName.resolve(name);
      await host.waitForHeadOtherThan(name);
      otherNames.push(await readReadingName(host));
    });
    const run = new Runtime(queryable, appListing([], [], [], [watchingTrigger])).runTriggers(unabortedSignal());
    const name = await readName.promise;

    await queryable.store.commit({ roots: [lateNote], at: 0 });
    await run;
    expect(otherNames).toEqual([await readHeadName(queryable)]);
    expect(otherNames).not.toContain(name);
  });

  it("ends the wait of a trigger though a trigger listed before it has failed the run", async () => {
    const triggerError = new Error("the trigger has no source");
    const throwingTrigger = new Trigger(listedAction(annotate), () => {
      throw triggerError;
    });
    const readName = Promise.withResolvers<Link<unknown>>();
    const waitEnd = Promise.withResolvers<void>();
    const watchingTrigger = new Trigger(listedAction(annotate), async (host) => {
      const name = await readReadingName(host);
      readName.resolve(name);
      await host.waitForHeadOtherThan(name);
      waitEnd.resolve();
    });
    const runtime = await runtimeOf([listedAction(annotate)], throwingTrigger, watchingTrigger);
    const { client } = pageOf(runtime);

    await expect(runtime.runTriggers(unabortedSignal())).rejects.toBe(triggerError);
    await readName.promise;
    await client.perform(annotate, { note, text: "seen" });
    await waitEnd.promise;
  });

  it("fails what a trigger waits for once its signal aborts, and what the trigger asks after", async () => {
    const waitErrors: unknown[] = [];
    const waitingTrigger = new Trigger(listedAction(annotate), async (host) => {
      const name = await readReadingName(host);
      await host.waitForHeadOtherThan(name).catch((error: unknown) => waitErrors.push(error));
      await host.waitForHeadOtherThan(name).catch((error: unknown) => waitErrors.push(error));
    });
    const runtime = await runtimeOf([], waitingTrigger);
    const controller = new AbortController();
    const run = runtime.runTriggers(controller.signal);

    await setImmediate();
    expect(waitErrors).toEqual([]);
    controller.abort();
    await run;
    expect(waitErrors).toEqual([controller.signal.reason, controller.signal.reason]);
  });

  it("fails what a trigger asks of its host after its signal aborted, though the head of the store is by then other than the one that the trigger names, and begins no action", async () => {
    const readName = Promise.withResolvers<Link<unknown>>();
    const abortCompletion = Promise.withResolvers<void>();
    const askErrors: unknown[] = [];
    const lateTrigger = new Trigger(listedAction(annotate), async (host) => {
      const name = await readReadingName(host);
      readName.resolve(name);
      await abortCompletion.promise;
      await host.waitForHeadOtherThan(name).catch((error: unknown) => askErrors.push(error));
      await host.perform({ note, text: "after the abort" }).catch((error: unknown) => askErrors.push(error));
      await host.reading().catch((error: unknown) => askErrors.push(error));
    });
    const runtime = await runtimeOf([listedAction(annotate)], lateTrigger);
    const { client } = pageOf(runtime);
    const controller = new AbortController();
    const run = runtime.runTriggers(controller.signal);

    await readName.promise;
    await client.perform(annotate, { note, text: "seen" });
    controller.abort();
    abortCompletion.resolve();
    await run;
    const { reason } = controller.signal;
    expect(askErrors).toEqual([reason, reason, reason]);
    await expect(client.readBlob(annotationOf("after the abort").link)).rejects.toThrow(
      new AbsentBlob(annotationOf("after the abort").link).message,
    );
  });

  it("fails what a trigger asks where its signal had aborted before the triggers ran", async () => {
    const askingTrigger = new Trigger(listedAction(annotate), (host) => host.waitForHeadOtherThan(note.link));
    const runtime = await runtimeOf([], askingTrigger);
    const signal = AbortSignal.abort();

    await expect(runtime.runTriggers(signal)).rejects.toBe(signal.reason);
  });

  it("leaves nothing listening to its signal once a trigger that waited for another head has ended", async () => {
    const readName = Promise.withResolvers<Link<unknown>>();
    const watchingTrigger = new Trigger(listedAction(annotate), async (host) => {
      const name = await readReadingName(host);
      readName.resolve(name);
      await host.waitForHeadOtherThan(name);
    });
    const runtime = await runtimeOf([listedAction(annotate)], watchingTrigger);
    const { client } = pageOf(runtime);
    const { signal } = new AbortController();
    const run = runtime.runTriggers(signal);

    await readName.promise;
    await client.perform(annotate, { note, text: "seen" });
    await run;
    expect(getEventListeners(signal, "abort")).toEqual([]);
  });
});
