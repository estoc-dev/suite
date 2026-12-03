import { ServingWorker } from "@estoc/channel";
import { LinkValue } from "@estoc/object";
import { describe, expect, it, onTestFinished } from "vitest";
import { Client, callsChannel, Growth, growthChannel, listedAction, Runtime } from "../src/index.ts";
import { serveRuntimeChannels } from "../src/worker-channels.ts";
import { annotate, appListing, note, storeOfNote } from "./fixtures.ts";

function pageOfWorker(runtime: Promise<Runtime>): { client: Client; growth: Growth } {
  const scope = new EventTarget();
  serveRuntimeChannels(scope, runtime);
  const worker = new ServingWorker(
    Object.assign(new EventTarget(), {
      postMessage: (data: unknown) => scope.dispatchEvent(new MessageEvent("message", { data })),
      terminate() {},
    }),
  );
  const channels = [callsChannel(worker), growthChannel(worker)] as const;
  onTestFinished(() => {
    for (const channel of channels) channel.close();
  });
  return { client: new Client(channels[0]), growth: new Growth(channels[1]) };
}

describe("a page of a worker that serves a runtime", () => {
  it("has its actions performed on one channel, and is told on another the count of blobs once they wrote", async () => {
    const opening = Promise.withResolvers<Runtime>();
    const { client, growth } = pageOfWorker(opening.promise);
    const blobs = client.page("Blobs", 0, 0);
    opening.resolve(new Runtime(await storeOfNote(), appListing([], [listedAction(annotate)])));
    const readCount = (await blobs).blobCount;
    expect(await growth.blobCountPast(-1)).toBe(readCount);

    await client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
    expect(await growth.blobCountPast(readCount)).toBe(readCount + 1);
  });

  it("is refused each call with what failed the runtime, and has the channel it would be told on closed", async () => {
    const { client, growth } = pageOfWorker(Promise.reject(new Error("the files are open elsewhere")));
    const growthPastNone = expect(growth.blobCountPast(-1)).rejects.toThrow("the channel closed before the store grew");
    await expect(client.page("Blobs", 0, 0)).rejects.toThrow("the files are open elsewhere");
    await growthPastNone;
  });
});
