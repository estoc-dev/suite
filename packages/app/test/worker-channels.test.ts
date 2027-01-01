import { ServingWorker } from "@estoc/channel";
import { describe, expect, it, onTestFinished } from "vitest";
import { Client, callsChannel, listedAction, Runtime } from "../src/index.ts";
import { serveRuntimeChannels } from "../src/worker-channels.ts";
import { annotate, appListing, note, queryableOfNote } from "./fixtures.ts";

function pageOfWorker(runtime: Promise<Runtime>): Client {
  const scope = new EventTarget();
  serveRuntimeChannels(scope, runtime);
  const worker = new ServingWorker(
    Object.assign(new EventTarget(), {
      postMessage: (data: unknown) => scope.dispatchEvent(new MessageEvent("message", { data })),
      terminate() {},
    }),
  );
  const calls = callsChannel(worker);
  onTestFinished(() => calls.close());
  return new Client(calls);
}

describe("a page of a worker that serves a runtime", () => {
  it("is answered once the runtime opens the calls that it made before, and is given a head other than the one it read once an action that it had performed wrote", async () => {
    const opening = Promise.withResolvers<Runtime>();
    const client = pageOfWorker(opening.promise);
    const snapshot = client.snapshot();
    opening.resolve(Runtime.open(await queryableOfNote(), appListing([], [listedAction(annotate)])));
    const { name } = await snapshot;
    const otherHead = client.readHeadOtherThan(name);

    await client.perform(annotate, { note, text: "seen" });
    expect((await otherHead).name).toBe((await client.snapshot()).name);
  });

  it("is refused each call with what failed the runtime", async () => {
    const client = pageOfWorker(Promise.reject(new Error("the files are open elsewhere")));
    await expect(client.snapshot()).rejects.toThrow("the files are open elsewhere");
    await expect(client.readHeadOtherThan(note.link)).rejects.toThrow("the files are open elsewhere");
  });
});
