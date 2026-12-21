import { ServingWorker } from "@estoc/channel";
import { Reference } from "@estoc/object";
import { describe, expect, it, onTestFinished } from "vitest";
import { Client, callsChannel, Growth, growthChannel, listedAction, Runtime } from "../src/index.ts";
import { serveRuntimeChannels } from "../src/worker-channels.ts";
import { annotate, appListing, note, queryableOfNote } from "./fixtures.ts";

function pageOfWorker(runtime: Promise<Runtime>): { client: Client; growth: Growth } {
  const scope = new EventTarget();
  serveRuntimeChannels(scope, runtime);
  const worker = new ServingWorker(
    Object.assign(new EventTarget(), {
      postMessage: (data: unknown) => scope.dispatchEvent(new MessageEvent("message", { data })),
      terminate() {},
    }),
  );
  const calls = callsChannel(worker);
  const growth = growthChannel(worker);
  onTestFinished(() => {
    calls.close();
    growth.close();
  });
  return { client: new Client(calls), growth: new Growth(growth) };
}

describe("a page of a worker that serves a runtime", () => {
  it("has its actions performed on one channel, and is told on another the revision of the store once they wrote", async () => {
    const opening = Promise.withResolvers<Runtime>();
    const { client, growth } = pageOfWorker(opening.promise);
    const blobs = client.page("Blobs", 0, 0);
    opening.resolve(new Runtime(await queryableOfNote(), appListing([], [listedAction(annotate)])));
    const readRevision = (await blobs).revision;
    expect(await growth.revisionPast(-1)).toBe(readRevision);

    await client.perform(annotate, { note: Reference.fromBlob(note), text: "seen" });
    expect(await growth.revisionPast(readRevision)).toBe(readRevision + 1);
  });

  it("is refused each call with what failed the runtime, and has the channel it would be told on closed", async () => {
    const { client, growth } = pageOfWorker(Promise.reject(new Error("the files are open elsewhere")));
    const growthPastNone = expect(growth.revisionPast(-1)).rejects.toThrow("the channel closed before the store grew");
    await expect(client.page("Blobs", 0, 0)).rejects.toThrow("the files are open elsewhere");
    await growthPastNone;
  });
});
